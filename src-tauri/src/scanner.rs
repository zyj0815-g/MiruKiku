use crate::archive::{
    archive_format_label, is_supported_archive, list_archive_entries, normalize_inner_path,
    read_archive_entry_bytes,
};
use crate::db::{Database, ScannedFileInsert, ScannedWorkInsert};
use crate::models::ScanReport;
use crate::subtitle::normalize_stem_for_match;
use anyhow::Result;
use lofty::prelude::{AudioFile, TaggedFileExt};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use walkdir::WalkDir;

fn dlsite_code_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[^A-Z0-9])([RBV]J\d{6,8})(?:[^0-9]|$)").expect("valid RJ/BJ/VJ regex")
    })
}

pub fn extract_dlsite_code(text: &str) -> Option<String> {
    dlsite_code_regex()
        .captures(text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_uppercase())
}

/// Extract circle name if folder follows `[CircleName] Title` or `【CircleName】Title` convention.
pub fn extract_bracketed_circle(text: &str) -> Option<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^\s*(?:\[(?:RJ|BJ|VJ)\d{6,8}\]\s*)?[\[【]([^\]】]{2,40})[\]】]").unwrap()
    });
    re.captures(text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| extract_dlsite_code(s).is_none())
}

/// Clean folder/archive name into a pleasant fallback display title.
pub fn clean_fallback_title(raw_name: &str, code: Option<&str>) -> String {
    let mut s = raw_name.to_string();
    // Remove archive extension
    for ext in [".zip", ".cbz", ".7z", ".cb7", ".ZIP", ".CBZ", ".7Z", ".CB7"] {
        if s.ends_with(ext) {
            s.truncate(s.len() - ext.len());
        }
    }
    if let Some(c) = code {
        let re = Regex::new(&format!(r"(?i)[\[\(【]?\s*{}\s*[\]\)】]?[-_\s]*", regex::escape(c)))
            .ok();
        if let Some(r) = re {
            let stripped = r.replace(&s, "").trim().to_string();
            if !stripped.is_empty() {
                s = stripped;
            }
        }
    }
    let trimmed = s.trim();
    if trimmed.is_empty() {
        code.unwrap_or(raw_name).to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn classify_extension(name: &str) -> &'static str {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase());
    match ext.as_deref() {
        Some("mp3" | "wav" | "flac" | "m4a" | "aac" | "ogg" | "opus" | "wma" | "aiff") => "audio",
        Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif" | "jfif") => "image",
        Some("pdf") => "pdf",
        Some("lrc" | "vtt" | "srt" | "ass") => "subtitle",
        Some("txt" | "md" | "nfo" | "log" | "json") => "text",
        Some("exe" | "bat" | "cmd" | "sh" | "appimage" | "lnk" | "desktop") => "executable",
        Some("zip" | "cbz" | "7z" | "cb7") => "archive",
        _ => "other",
    }
}

#[derive(Debug, Clone)]
pub struct AudioTrackDurationInput<'a> {
    pub name: &'a str,
    pub parent_path: &'a str,
    pub audio_format: Option<&'a str>,
    pub duration_sec: f64,
}

fn audio_format_priority(fmt: &str) -> i32 {
    match fmt {
        "WAV" => 100,
        "FLAC" => 90,
        "MP3" => 80,
        "M4A" => 70,
        "AAC" => 65,
        "OGG" => 60,
        "OPUS" => 55,
        _ => 10,
    }
}

fn durations_approx_equal(a: f64, b: f64) -> bool {
    let tol = (a.max(b) * 0.08).max(5.0);
    (a - b).abs() <= tol
}

fn is_negative_variant_folder(parent_path: &str) -> bool {
    let lower = parent_path.to_lowercase();
    lower.contains("なし")
        || lower.contains("無し")
        || lower.contains("no_se")
        || lower.contains("no se")
        || lower.contains("no_bgm")
        || lower.contains("no bgm")
        || lower.contains("seoff")
        || lower.contains("bgmoff")
        || lower.contains("off")
}

fn is_digits_only(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())
}

/// Compute effective single-copy audio duration for a work.
///
/// Strategy:
/// 1. Group positive-duration tracks by uppercase `audio_format` and pick the highest-priority
///    format (`WAV > FLAC > MP3 > M4A > AAC > OGG > OPUS > other`) covering at least 50% of the
///    largest distinct-stem count across formats (avoids double-counting MP3 + WAV duplicates).
/// 2. Within the chosen format, group by `parent_path` folder and deduplicate alternate-version
///    folders (e.g., `SEあり` vs `SEなし`, `BGMあり` vs `BGMなし`) using folder-level track count
///    & duration matching, then per-track normalized stem matching while preserving genuinely
///    distinct folders like `Disc1/01.wav` vs `Disc2/01.wav` when durations differ.
pub fn compute_effective_audio_duration(tracks: &[AudioTrackDurationInput<'_>]) -> f64 {
    let valid: Vec<&AudioTrackDurationInput<'_>> = tracks
        .iter()
        .filter(|t| t.duration_sec.is_finite() && t.duration_sec > 0.0)
        .collect();
    if valid.is_empty() {
        return 0.0;
    }

    // 1. Group by format
    let mut by_format: HashMap<String, Vec<&AudioTrackDurationInput<'_>>> = HashMap::new();
    for t in &valid {
        let fmt = t
            .audio_format
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                Path::new(t.name)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.trim().to_ascii_uppercase())
            })
            .unwrap_or_else(|| "OTHER".to_string());
        by_format.entry(fmt).or_default().push(*t);
    }

    let mut max_stems = 0usize;
    let mut format_stem_counts: HashMap<String, usize> = HashMap::new();
    for (fmt, list) in &by_format {
        let mut stems = HashSet::new();
        for t in list {
            let st = normalize_stem_for_match(t.name);
            if st.is_empty() {
                stems.insert(t.name.to_lowercase());
            } else {
                stems.insert(st);
            }
        }
        let cnt = stems.len();
        if cnt > max_stems {
            max_stems = cnt;
        }
        format_stem_counts.insert(fmt.clone(), cnt);
    }

    let threshold = if max_stems == 0 {
        0
    } else {
        (max_stems + 1) / 2
    };
    let chosen_fmt = by_format
        .keys()
        .filter(|fmt| *format_stem_counts.get(*fmt).unwrap_or(&0) >= threshold)
        .max_by(|a, b| {
            audio_format_priority(a)
                .cmp(&audio_format_priority(b))
                .then_with(|| {
                    format_stem_counts
                        .get(*a)
                        .unwrap_or(&0)
                        .cmp(format_stem_counts.get(*b).unwrap_or(&0))
                })
                .then_with(|| a.cmp(b))
        })
        .cloned()
        .unwrap();

    let chosen_tracks = &by_format[&chosen_fmt];

    // 2. Group tracks within chosen format by folder
    let mut by_folder: HashMap<&str, Vec<&AudioTrackDurationInput<'_>>> = HashMap::new();
    for t in chosen_tracks {
        by_folder.entry(t.parent_path).or_default().push(*t);
    }

    if by_folder.len() <= 1 {
        return chosen_tracks.iter().map(|t| t.duration_sec).sum();
    }

    let mut folders: Vec<(&str, Vec<&AudioTrackDurationInput<'_>>)> = by_folder.into_iter().collect();
    folders.sort_by(|(pa, ta), (pb, tb)| {
        tb.len()
            .cmp(&ta.len())
            .then_with(|| {
                is_negative_variant_folder(pa).cmp(&is_negative_variant_folder(pb))
            })
            .then_with(|| pa.cmp(pb))
    });

    let mut accepted_folders: Vec<Vec<(String, f64)>> = Vec::new();
    let mut accepted_tracks: Vec<(String, f64, &str)> = Vec::new();
    let mut total = 0.0f64;

    for (folder_path, mut list) in folders {
        list.sort_by(|a, b| natord::compare_ignore_case(a.name, b.name));
        let normalized_list: Vec<(String, f64)> = list
            .iter()
            .map(|t| (normalize_stem_for_match(t.name), t.duration_sec))
            .collect();

        // Folder-level duplicate check (catches renamed folders like SEあり_01 vs SEなし_01)
        let is_dup_folder = normalized_list.len() >= 2
            && accepted_folders.iter().any(|existing| {
                existing.len() == normalized_list.len()
                    && existing
                        .iter()
                        .zip(normalized_list.iter())
                        .all(|((_, d1), (_, d2))| durations_approx_equal(*d1, *d2))
            });
        if is_dup_folder {
            continue;
        }

        let mut kept_in_folder: Vec<(String, f64)> = Vec::new();
        for (stem, dur) in normalized_list {
            let is_dup_track = !stem.is_empty()
                && accepted_tracks.iter().any(|(ex_stem, ex_dur, ex_folder)| {
                    *ex_folder != folder_path
                        && *ex_stem == stem
                        && (!is_digits_only(&stem) || durations_approx_equal(*ex_dur, dur))
                });
            if !is_dup_track {
                total += dur;
                kept_in_folder.push((stem.clone(), dur));
                accepted_tracks.push((stem, dur, folder_path));
            }
        }
        if !kept_in_folder.is_empty() {
            accepted_folders.push(kept_in_folder);
        }
    }

    total
}

fn is_hidden_or_junk(name: &str) -> bool {
    let lower = name.to_lowercase();
    name.starts_with('.')
        || lower == "__macosx"
        || lower == "thumbs.db"
        || lower == "desktop.ini"
}

fn cover_priority(name: &str) -> i32 {
    let lower = name.to_lowercase();
    if lower.contains("main") || lower.contains("cover") || lower.contains("folder") || lower.contains("jacket") {
        100
    } else if lower.contains("thumb") || lower.contains("title") || lower.contains("000") || lower.contains("001") || lower.contains("01.") {
        60
    } else {
        10
    }
}

fn executable_priority(name: &str) -> i32 {
    let lower = name.to_lowercase();
    if lower == "game.exe" || lower == "start.exe" || lower == "play.exe" || lower == "launch.sh" {
        100
    } else if lower.contains("unins") || lower.contains("config") || lower.contains("setup") || lower.contains("crash") {
        1
    } else if lower.ends_with(".exe") || lower.ends_with(".sh") || lower.ends_with(".appimage") {
        50
    } else {
        20
    }
}

/// Discover candidate work paths under a library root.
/// Handles both:
/// - Direct work directories (`root/RJ01234567_Title/`)
/// - Direct work archives (`root/RJ01234567.7z`, `root/Comic.cbz`)
/// - Grouping/Circle directories (`root/CircleA/RJ01234567/`, `root/CircleA/RJ01234568.zip`):
///   if a direct child folder has no RJ code AND no direct media files, and contains child entries
///   that have RJ codes or archives, unwrap one level so each child is indexed as its own work!
fn discover_work_targets(root_path: &Path) -> Result<Vec<(PathBuf, Option<String>)>> {
    let mut targets = Vec::new();
    let entries = fs::read_dir(root_path)?;

    let mut children: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| !is_hidden_or_junk(n))
                .unwrap_or(false)
        })
        .collect();
    children.sort();

    for child in children {
        let name = child
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();

        if child.is_file() {
            if is_supported_archive(&child) {
                targets.push((child, None));
            }
            continue;
        }

        if child.is_dir() {
            // If directory itself has a DLsite code, treat as one work directly
            if extract_dlsite_code(name).is_some() {
                targets.push((child, None));
                continue;
            }

            // Check if this directory is a container folder (e.g., organized by Circle or Category)
            let sub_entries: Vec<PathBuf> = fs::read_dir(&child)
                .map(|rd| {
                    rd.filter_map(|e| e.ok().map(|e| e.path()))
                        .filter(|p| {
                            p.file_name()
                                .and_then(|n| n.to_str())
                                .map(|n| !is_hidden_or_junk(n))
                                .unwrap_or(false)
                        })
                        .collect()
                })
                .unwrap_or_default();

            let has_direct_media = sub_entries.iter().any(|p| {
                p.is_file()
                    && matches!(
                        classify_extension(p.file_name().and_then(|n| n.to_str()).unwrap_or("")),
                        "audio" | "image" | "pdf" | "executable"
                    )
            });

            let child_works: Vec<PathBuf> = sub_entries
                .iter()
                .filter(|p| {
                    let sname = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    extract_dlsite_code(sname).is_some() || (p.is_file() && is_supported_archive(p))
                })
                .cloned()
                .collect();

            if !has_direct_media && !child_works.is_empty() {
                let circle_hint = Some(name.to_string());
                for cw in child_works {
                    targets.push((cw, circle_hint.clone()));
                }
            } else {
                targets.push((child, None));
            }
        }
    }

    Ok(targets)
}

pub fn scan_library_root(
    db: &Database,
    root_id: i64,
    covers_dir: &Path,
) -> Result<ScanReport> {
    let root = db.get_library_root(root_id)?;
    let root_path = PathBuf::from(&root.path);
    fs::create_dir_all(covers_dir)?;

    let mut report = ScanReport {
        root_id,
        root_path: root.path.clone(),
        works_added: 0,
        works_updated: 0,
        files_indexed: 0,
        archives_indexed: 0,
        errors: Vec::new(),
    };

    if !root_path.exists() {
        report
            .errors
            .push(format!("目录不存在: {}", root_path.display()));
        return Ok(report);
    }

    let targets = discover_work_targets(&root_path)?;

    for (target_path, parent_circle_hint) in targets {
        match index_single_work(root_id, &target_path, parent_circle_hint, covers_dir) {
            Ok((work_insert, archives_count)) => {
                let files_count = work_insert.files.len();
                match db.upsert_scanned_work(&work_insert) {
                    Ok((_id, is_new)) => {
                        if is_new {
                            report.works_added += 1;
                        } else {
                            report.works_updated += 1;
                        }
                        report.files_indexed += files_count;
                        report.archives_indexed += archives_count;
                    }
                    Err(e) => {
                        report.errors.push(format!(
                            "保存作品 {} 失败: {}",
                            target_path.display(),
                            e
                        ));
                    }
                }
            }
            Err(e) => {
                report
                    .errors
                    .push(format!("扫描 {} 失败: {}", target_path.display(), e));
            }
        }
    }

    db.mark_root_scanned(root_id)?;
    Ok(report)
}

fn ensure_parent_dirs(
    files: &mut Vec<ScannedFileInsert>,
    seen_dirs: &mut HashSet<String>,
    vpath: &str,
) {
    let parts: Vec<&str> = vpath.split('/').collect();
    if parts.len() <= 1 {
        return;
    }
    let mut current = String::new();
    for i in 0..parts.len() - 1 {
        let parent = current.clone();
        if !current.is_empty() {
            current.push('/');
        }
        current.push_str(parts[i]);
        if seen_dirs.insert(current.clone()) {
            files.push(ScannedFileInsert {
                virtual_path: current.clone(),
                name: parts[i].to_string(),
                parent_path: parent,
                is_dir: true,
                is_archive_container: false,
                disk_path: None,
                archive_path: None,
                inner_path: None,
                kind: "dir".to_string(),
                size_bytes: 0,
                duration_sec: None,
                audio_format: None,
                sample_rate: None,
                bitrate_kbps: None,
            });
        }
    }
}

fn probe_local_audio(path: &Path) -> (Option<f64>, Option<String>, Option<i64>, Option<i64>) {
    let fmt = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_uppercase());
    match lofty::read_from_path(path) {
        Ok(tagged) => {
            let props = tagged.properties();
            let dur = props.duration().as_secs_f64();
            let duration_sec = if dur > 0.0 { Some(dur) } else { None };
            let sample_rate = props.sample_rate().map(|v| v as i64);
            let bitrate = props.audio_bitrate().map(|v| v as i64);
            (duration_sec, fmt, sample_rate, bitrate)
        }
        Err(_) => (None, fmt, None, None),
    }
}

fn extract_embedded_audio_cover(path: &Path) -> Option<(Vec<u8>, String)> {
    let tagged = lofty::read_from_path(path).ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pic = tag.pictures().first()?;
    let ext = match pic.mime_type() {
        Some(lofty::picture::MimeType::Png) => "png",
        Some(lofty::picture::MimeType::Gif) => "gif",
        Some(lofty::picture::MimeType::Bmp) => "bmp",
        _ => "jpg",
    };
    Some((pic.data().to_vec(), ext.to_string()))
}

fn save_cached_cover(source_key: &str, bytes: &[u8], ext: &str, covers_dir: &Path) -> Result<String> {
    let mut hasher = Sha256::new();
    hasher.update(source_key.as_bytes());
    let hash = hex::encode(hasher.finalize());
    let clean_ext = ext.trim_start_matches('.').to_lowercase();
    let final_ext = if clean_ext.is_empty() { "jpg" } else { &clean_ext };
    let dest = covers_dir.join(format!("local_{}.{}", &hash[..20], final_ext));
    fs::write(&dest, bytes)?;
    Ok(dest.to_string_lossy().to_string())
}

fn index_single_work(
    root_id: i64,
    target_path: &Path,
    parent_circle_hint: Option<String>,
    covers_dir: &Path,
) -> Result<(ScannedWorkInsert, usize)> {
    let raw_name = target_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled");
    let work_code = extract_dlsite_code(raw_name);
    let source_type = if work_code.is_some() {
        "dlsite".to_string()
    } else {
        "local".to_string()
    };
    let title = clean_fallback_title(raw_name, work_code.as_deref());
    let inferred_circle = extract_bracketed_circle(raw_name).or(parent_circle_hint);
    let source_path_str = target_path.to_string_lossy().to_string();

    let mut files: Vec<ScannedFileInsert> = Vec::new();
    let mut seen_dirs: HashSet<String> = HashSet::new();
    let mut archives_indexed: usize = 0;
    let mut total_size_bytes: i64 = 0;

    let is_archive = target_path.is_file() && is_supported_archive(target_path);
    let archive_format = if is_archive {
        archive_format_label(target_path)
    } else {
        None
    };

    if is_archive {
        total_size_bytes = fs::metadata(target_path).map(|m| m.len() as i64).unwrap_or(0);
        archives_indexed += 1;
        let entries = list_archive_entries(target_path)?;
        for e in entries {
            if e.is_dir {
                if seen_dirs.insert(e.inner_path.clone()) {
                    let parent = e
                        .inner_path
                        .rsplit_once('/')
                        .map(|(p, _)| p.to_string())
                        .unwrap_or_default();
                    let name = e
                        .inner_path
                        .rsplit_once('/')
                        .map(|(_, n)| n.to_string())
                        .unwrap_or_else(|| e.inner_path.clone());
                    files.push(ScannedFileInsert {
                        virtual_path: e.inner_path,
                        name,
                        parent_path: parent,
                        is_dir: true,
                        is_archive_container: false,
                        disk_path: None,
                        archive_path: None,
                        inner_path: None,
                        kind: "dir".to_string(),
                        size_bytes: 0,
                        duration_sec: None,
                        audio_format: None,
                        sample_rate: None,
                        bitrate_kbps: None,
                    });
                }
                continue;
            }
            ensure_parent_dirs(&mut files, &mut seen_dirs, &e.inner_path);
            let parent = e
                .inner_path
                .rsplit_once('/')
                .map(|(p, _)| p.to_string())
                .unwrap_or_default();
            let name = e
                .inner_path
                .rsplit_once('/')
                .map(|(_, n)| n.to_string())
                .unwrap_or_else(|| e.inner_path.clone());
            let kind = classify_extension(&name).to_string();
            let audio_format = if kind == "audio" {
                Path::new(&name)
                    .extension()
                    .and_then(|x| x.to_str())
                    .map(|x| x.to_uppercase())
            } else {
                None
            };
            files.push(ScannedFileInsert {
                virtual_path: e.inner_path.clone(),
                name,
                parent_path: parent,
                is_dir: false,
                is_archive_container: false,
                disk_path: None,
                archive_path: Some(source_path_str.clone()),
                inner_path: Some(e.inner_path),
                kind,
                size_bytes: e.size_bytes as i64,
                duration_sec: None,
                audio_format,
                sample_rate: None,
                bitrate_kbps: None,
            });
        }
    } else {
        // Walk local directory AND expand any nested ZIP/7z archives as virtual folders!
        for entry in WalkDir::new(target_path)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                let n = e.file_name().to_str().unwrap_or("");
                !is_hidden_or_junk(n)
            })
            .flatten()
        {
            if entry.depth() == 0 {
                continue;
            }
            let abs = entry.path();
            let rel = abs
                .strip_prefix(target_path)
                .map(|p| normalize_inner_path(&p.to_string_lossy()))
                .unwrap_or_default();
            if rel.is_empty() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let parent = rel
                .rsplit_once('/')
                .map(|(p, _)| p.to_string())
                .unwrap_or_default();

            if entry.file_type().is_dir() {
                if seen_dirs.insert(rel.clone()) {
                    files.push(ScannedFileInsert {
                        virtual_path: rel,
                        name,
                        parent_path: parent,
                        is_dir: true,
                        is_archive_container: false,
                        disk_path: Some(abs.to_string_lossy().to_string()),
                        archive_path: None,
                        inner_path: None,
                        kind: "dir".to_string(),
                        size_bytes: 0,
                        duration_sec: None,
                        audio_format: None,
                        sample_rate: None,
                        bitrate_kbps: None,
                    });
                }
                continue;
            }

            let file_size = entry.metadata().map(|m| m.len() as i64).unwrap_or(0);
            total_size_bytes += file_size;

            // Nested ZIP/CBZ/7z/CB7 inside a work folder -> mount virtually!
            if is_supported_archive(abs) {
                archives_indexed += 1;
                if seen_dirs.insert(rel.clone()) {
                    files.push(ScannedFileInsert {
                        virtual_path: rel.clone(),
                        name: name.clone(),
                        parent_path: parent,
                        is_dir: true,
                        is_archive_container: true,
                        disk_path: Some(abs.to_string_lossy().to_string()),
                        archive_path: Some(abs.to_string_lossy().to_string()),
                        inner_path: None,
                        kind: "archive".to_string(),
                        size_bytes: file_size,
                        duration_sec: None,
                        audio_format: None,
                        sample_rate: None,
                        bitrate_kbps: None,
                    });
                }
                if let Ok(sub_entries) = list_archive_entries(abs) {
                    let abs_str = abs.to_string_lossy().to_string();
                    for se in sub_entries {
                        let vpath = format!("{}/{}", rel, se.inner_path);
                        if se.is_dir {
                            if seen_dirs.insert(vpath.clone()) {
                                let sp = vpath
                                    .rsplit_once('/')
                                    .map(|(p, _)| p.to_string())
                                    .unwrap_or_default();
                                let sn = vpath
                                    .rsplit_once('/')
                                    .map(|(_, n)| n.to_string())
                                    .unwrap_or_else(|| vpath.clone());
                                files.push(ScannedFileInsert {
                                    virtual_path: vpath,
                                    name: sn,
                                    parent_path: sp,
                                    is_dir: true,
                                    is_archive_container: false,
                                    disk_path: None,
                                    archive_path: Some(abs_str.clone()),
                                    inner_path: Some(se.inner_path),
                                    kind: "dir".to_string(),
                                    size_bytes: 0,
                                    duration_sec: None,
                                    audio_format: None,
                                    sample_rate: None,
                                    bitrate_kbps: None,
                                });
                            }
                            continue;
                        }
                        ensure_parent_dirs(&mut files, &mut seen_dirs, &vpath);
                        let sp = vpath
                            .rsplit_once('/')
                            .map(|(p, _)| p.to_string())
                            .unwrap_or_default();
                        let sn = vpath
                            .rsplit_once('/')
                            .map(|(_, n)| n.to_string())
                            .unwrap_or_else(|| vpath.clone());
                        let skind = classify_extension(&sn).to_string();
                        let audio_format = if skind == "audio" {
                            Path::new(&sn)
                                .extension()
                                .and_then(|x| x.to_str())
                                .map(|x| x.to_uppercase())
                        } else {
                            None
                        };
                        files.push(ScannedFileInsert {
                            virtual_path: vpath,
                            name: sn,
                            parent_path: sp,
                            is_dir: false,
                            is_archive_container: false,
                            disk_path: None,
                            archive_path: Some(abs_str.clone()),
                            inner_path: Some(se.inner_path),
                            kind: skind,
                            size_bytes: se.size_bytes as i64,
                            duration_sec: None,
                            audio_format,
                            sample_rate: None,
                            bitrate_kbps: None,
                        });
                    }
                }
                continue;
            }

            let kind = classify_extension(&name).to_string();
            let (duration_sec, audio_format, sample_rate, bitrate_kbps) = if kind == "audio" {
                probe_local_audio(abs)
            } else {
                (None, None, None, None)
            };

            files.push(ScannedFileInsert {
                virtual_path: rel,
                name,
                parent_path: parent,
                is_dir: false,
                is_archive_container: false,
                disk_path: Some(abs.to_string_lossy().to_string()),
                archive_path: None,
                inner_path: None,
                kind,
                size_bytes: file_size,
                duration_sec,
                audio_format,
                sample_rate,
                bitrate_kbps,
            });
        }
    }

    // Aggregate counts, duration, subtitle matches, cover, and game launch target
    let mut audio_count = 0i64;
    let mut image_count = 0i64;
    let mut pdf_count = 0i64;
    let mut game_exe_count = 0i64;
    let mut duration_inputs: Vec<AudioTrackDurationInput<'_>> = Vec::new();

    let mut subtitles: Vec<&ScannedFileInsert> = Vec::new();
    let mut audios: Vec<&ScannedFileInsert> = Vec::new();
    let mut best_cover: Option<(i32, &ScannedFileInsert)> = None;
    let mut best_exe: Option<(i32, String)> = None;

    for f in &files {
        if f.is_dir {
            continue;
        }
        match f.kind.as_str() {
            "audio" => {
                audio_count += 1;
                if !is_archive && f.disk_path.is_some() {
                    if let Some(d) = f.duration_sec {
                        if d > 0.0 {
                            duration_inputs.push(AudioTrackDurationInput {
                                name: &f.name,
                                parent_path: &f.parent_path,
                                audio_format: f.audio_format.as_deref(),
                                duration_sec: d,
                            });
                        }
                    }
                }
                audios.push(f);
            }
            "image" => {
                image_count += 1;
                let prio = cover_priority(&f.name);
                if best_cover.map(|(p, _)| prio > p).unwrap_or(true) {
                    best_cover = Some((prio, f));
                }
            }
            "pdf" => {
                pdf_count += 1;
            }
            "subtitle" => {
                subtitles.push(f);
            }
            "executable" => {
                game_exe_count += 1;
                if let Some(dp) = &f.disk_path {
                    let prio = executable_priority(&f.name);
                    if best_exe.as_ref().map(|(p, _)| prio > *p).unwrap_or(true) {
                        best_exe = Some((prio, dp.clone()));
                    }
                }
            }
            _ => {}
        }
    }

    let total_duration_sec = if is_archive {
        0.0
    } else {
        compute_effective_audio_duration(&duration_inputs)
    };

    // Match subtitles to audio tracks (prefer same folder, fallback across whole work by normalized stem)
    let mut subtitle_matches: HashMap<String, String> = HashMap::new();
    if !subtitles.is_empty() && !audios.is_empty() {
        let sub_index: Vec<(String, &str, &str)> = subtitles
            .iter()
            .map(|s| {
                (
                    normalize_stem_for_match(&s.name),
                    s.parent_path.as_str(),
                    s.virtual_path.as_str(),
                )
            })
            .collect();

        for a in &audios {
            let a_stem = normalize_stem_for_match(&a.name);
            if a_stem.is_empty() {
                continue;
            }
            // 1. Exact stem in same folder
            if let Some((_, _, sub_vp)) = sub_index
                .iter()
                .find(|(st, parent, _)| *st == a_stem && *parent == a.parent_path)
            {
                subtitle_matches.insert(a.virtual_path.clone(), (*sub_vp).to_string());
                continue;
            }
            // 2. Exact stem anywhere in work (e.g., separate LRC/字幕 folder)
            if let Some((_, _, sub_vp)) = sub_index.iter().find(|(st, _, _)| *st == a_stem) {
                subtitle_matches.insert(a.virtual_path.clone(), (*sub_vp).to_string());
            }
        }
    }

    let has_subtitles = !subtitles.is_empty();

    // Determine best local cover (either image file on disk / inside archive, or embedded ID3/FLAC cover)
    let cover_path = if let Some((_, cover_entry)) = best_cover {
        if let Some(dp) = &cover_entry.disk_path {
            Some(dp.clone())
        } else if let (Some(ap), Some(ip)) = (&cover_entry.archive_path, &cover_entry.inner_path) {
            match read_archive_entry_bytes(Path::new(ap), ip) {
                Ok(bytes) => {
                    let ext = Path::new(ip)
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("jpg");
                    save_cached_cover(&source_path_str, &bytes, ext, covers_dir).ok()
                }
                Err(_) => None,
            }
        } else {
            None
        }
    } else {
        // Fallback: try embedded audio cover art from first local audio file
        audios
            .iter()
            .filter_map(|a| a.disk_path.as_deref())
            .find_map(|dp| {
                let (bytes, ext) = extract_embedded_audio_cover(Path::new(dp))?;
                save_cached_cover(&source_path_str, &bytes, &ext, covers_dir).ok()
            })
    };

    // Infer work_type from files and DLsite code prefix
    let work_type = if game_exe_count > 0 || work_code.as_deref().map(|c| c.starts_with("VJ")).unwrap_or(false) {
        if audio_count >= 3 && game_exe_count == 0 {
            "audio".to_string()
        } else {
            "game".to_string()
        }
    } else if audio_count > 0 && (image_count < 15 && pdf_count == 0) {
        "audio".to_string()
    } else if (image_count >= 3 || pdf_count > 0) && audio_count == 0 {
        "comic".to_string()
    } else if work_code.as_deref().map(|c| c.starts_with("BJ")).unwrap_or(false) {
        "comic".to_string()
    } else if audio_count > 0 && (image_count >= 15 || pdf_count > 0) {
        "mixed".to_string()
    } else if audio_count > 0 {
        "audio".to_string()
    } else if image_count > 0 || pdf_count > 0 {
        "comic".to_string()
    } else {
        "mixed".to_string()
    };

    Ok((
        ScannedWorkInsert {
            root_id,
            work_code,
            source_type,
            title,
            work_type,
            source_path: source_path_str,
            is_archive,
            archive_format,
            cover_path,
            has_subtitles,
            audio_count,
            image_count,
            pdf_count,
            game_exe_count,
            total_duration_sec,
            total_size_bytes,
            default_launch_target: best_exe.map(|(_, p)| p),
            inferred_circle,
            files,
            subtitle_matches,
        },
        archives_indexed,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_rj_bj_vj_codes() {
        assert_eq!(
            extract_dlsite_code("[RJ01234567] 雨夜耳语 ASMR"),
            Some("RJ01234567".to_string())
        );
        assert_eq!(
            extract_dlsite_code("bj456789_comic.cbz"),
            Some("BJ456789".to_string())
        );
        assert_eq!(
            extract_dlsite_code("Circle - VJ01020304 (v1.2).7z"),
            Some("VJ01020304".to_string())
        );
        assert_eq!(extract_dlsite_code("My Personal Soundscape"), None);
    }

    #[test]
    fn extracts_bracketed_circle_and_cleans_title() {
        assert_eq!(
            extract_bracketed_circle("[RJ01234567] [雨音工房] 深夜の耳かき"),
            Some("雨音工房".to_string())
        );
        assert_eq!(
            clean_fallback_title("[RJ01234567] 深夜の耳かき.zip", Some("RJ01234567")),
            "深夜の耳かき"
        );
    }

    #[test]
    fn duration_deduplicates_mp3_and_wav_mirrors() {
        let tracks = vec![
            AudioTrackDurationInput {
                name: "01_intro.wav",
                parent_path: "WAV",
                audio_format: Some("WAV"),
                duration_sec: 300.0,
            },
            AudioTrackDurationInput {
                name: "02_main.wav",
                parent_path: "WAV",
                audio_format: Some("WAV"),
                duration_sec: 600.0,
            },
            AudioTrackDurationInput {
                name: "01_intro.mp3",
                parent_path: "MP3",
                audio_format: Some("MP3"),
                duration_sec: 301.0,
            },
            AudioTrackDurationInput {
                name: "02_main.mp3",
                parent_path: "MP3",
                audio_format: Some("MP3"),
                duration_sec: 601.0,
            },
        ];
        assert!((compute_effective_audio_duration(&tracks) - 900.0).abs() < 0.01);
    }

    #[test]
    fn duration_handles_mp3_only_wav_only_and_flac_plus_mp3() {
        let mp3_only = vec![
            AudioTrackDurationInput {
                name: "01.mp3",
                parent_path: "",
                audio_format: Some("MP3"),
                duration_sec: 120.0,
            },
            AudioTrackDurationInput {
                name: "02.mp3",
                parent_path: "",
                audio_format: Some("MP3"),
                duration_sec: 180.0,
            },
        ];
        assert!((compute_effective_audio_duration(&mp3_only) - 300.0).abs() < 0.01);

        let wav_only = vec![AudioTrackDurationInput {
            name: "01.wav",
            parent_path: "",
            audio_format: Some("WAV"),
            duration_sec: 420.0,
        }];
        assert!((compute_effective_audio_duration(&wav_only) - 420.0).abs() < 0.01);

        let flac_and_mp3 = vec![
            AudioTrackDurationInput {
                name: "01.flac",
                parent_path: "FLAC",
                audio_format: Some("FLAC"),
                duration_sec: 200.0,
            },
            AudioTrackDurationInput {
                name: "02.flac",
                parent_path: "FLAC",
                audio_format: Some("FLAC"),
                duration_sec: 250.0,
            },
            AudioTrackDurationInput {
                name: "01.mp3",
                parent_path: "MP3",
                audio_format: Some("MP3"),
                duration_sec: 200.0,
            },
            AudioTrackDurationInput {
                name: "02.mp3",
                parent_path: "MP3",
                audio_format: Some("MP3"),
                duration_sec: 250.0,
            },
        ];
        assert!((compute_effective_audio_duration(&flac_and_mp3) - 450.0).abs() < 0.01);
    }

    #[test]
    fn duration_deduplicates_se_variant_folders_by_stem_or_duration() {
        // Same descriptive stem across SEあり / SEなし
        let same_stem = vec![
            AudioTrackDurationInput {
                name: "01_耳かき.wav",
                parent_path: "SEあり",
                audio_format: Some("WAV"),
                duration_sec: 500.0,
            },
            AudioTrackDurationInput {
                name: "02_睡眠.wav",
                parent_path: "SEあり",
                audio_format: Some("WAV"),
                duration_sec: 700.0,
            },
            AudioTrackDurationInput {
                name: "01_耳かき.wav",
                parent_path: "SEなし",
                audio_format: Some("WAV"),
                duration_sec: 498.0,
            },
            AudioTrackDurationInput {
                name: "02_睡眠.wav",
                parent_path: "SEなし",
                audio_format: Some("WAV"),
                duration_sec: 702.0,
            },
        ];
        assert!((compute_effective_audio_duration(&same_stem) - 1200.0).abs() < 0.01);

        // Renamed stems across SEあり / SEなし with matching track count & durations
        let renamed = vec![
            AudioTrackDurationInput {
                name: "SEあり_01.wav",
                parent_path: "SEあり",
                audio_format: Some("WAV"),
                duration_sec: 500.0,
            },
            AudioTrackDurationInput {
                name: "SEあり_02.wav",
                parent_path: "SEあり",
                audio_format: Some("WAV"),
                duration_sec: 700.0,
            },
            AudioTrackDurationInput {
                name: "SEなし_01.wav",
                parent_path: "SEなし",
                audio_format: Some("WAV"),
                duration_sec: 501.0,
            },
            AudioTrackDurationInput {
                name: "SEなし_02.wav",
                parent_path: "SEなし",
                audio_format: Some("WAV"),
                duration_sec: 697.0,
            },
        ];
        assert!((compute_effective_audio_duration(&renamed) - 1200.0).abs() < 0.01);
    }

    #[test]
    fn duration_preserves_distinct_discs_and_bonus_tracks() {
        let discs = vec![
            AudioTrackDurationInput {
                name: "01.wav",
                parent_path: "Disc1",
                audio_format: Some("WAV"),
                duration_sec: 300.0,
            },
            AudioTrackDurationInput {
                name: "02.wav",
                parent_path: "Disc1",
                audio_format: Some("WAV"),
                duration_sec: 400.0,
            },
            AudioTrackDurationInput {
                name: "01.wav",
                parent_path: "Disc2",
                audio_format: Some("WAV"),
                duration_sec: 620.0,
            },
            AudioTrackDurationInput {
                name: "02.wav",
                parent_path: "Disc2",
                audio_format: Some("WAV"),
                duration_sec: 150.0,
            },
        ];
        assert!((compute_effective_audio_duration(&discs) - 1470.0).abs() < 0.01);

        let with_bonus = vec![
            AudioTrackDurationInput {
                name: "01_main.wav",
                parent_path: "本編",
                audio_format: Some("WAV"),
                duration_sec: 900.0,
            },
            AudioTrackDurationInput {
                name: "01_tokuten.wav",
                parent_path: "特典",
                audio_format: Some("WAV"),
                duration_sec: 240.0,
            },
        ];
        assert!((compute_effective_audio_duration(&with_bonus) - 1140.0).abs() < 0.01);
    }
}
