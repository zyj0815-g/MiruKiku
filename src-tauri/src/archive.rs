use anyhow::{anyhow, Context, Result};
use encoding_rs::SHIFT_JIS;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use zip::CompressionMethod;

#[derive(Debug, Clone)]
pub struct ArchiveEntryInfo {
    pub inner_path: String, // normalized forward-slash path inside archive
    pub is_dir: bool,
    pub size_bytes: u64,
    pub raw_index: usize,
}

#[derive(Debug, Clone)]
pub enum StreamSource {
    /// Direct regular file on disk
    FilePath(PathBuf),
    /// Stored (uncompressed) entry inside a ZIP archive — zero extraction, O(1) Range seek!
    DirectZipSlice {
        archive_path: PathBuf,
        data_offset: u64,
        data_len: u64,
    },
}

pub fn is_zip_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .as_deref(),
        Some("zip" | "cbz")
    )
}

pub fn is_7z_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .as_deref(),
        Some("7z" | "cb7")
    )
}

pub fn is_supported_archive(path: &Path) -> bool {
    is_zip_path(path) || is_7z_path(path)
}

pub fn archive_format_label(path: &Path) -> Option<String> {
    if is_zip_path(path) {
        Some("zip".to_string())
    } else if is_7z_path(path) {
        Some("7z".to_string())
    } else {
        None
    }
}

/// Decode ZIP raw filename bytes safely — handles Shift_JIS (CP932) filenames from Japanese Windows archives
/// as well as standard UTF-8 ZIP entries.
fn decode_zip_filename(raw: &[u8]) -> String {
    if let Ok(s) = std::str::from_utf8(raw) {
        return normalize_inner_path(s);
    }
    let (cow, _, had_errors) = SHIFT_JIS.decode(raw);
    if !had_errors {
        return normalize_inner_path(&cow);
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(raw, true);
    let enc = detector.guess(None, true);
    let (decoded, _, _) = enc.decode(raw);
    normalize_inner_path(&decoded)
}

pub fn normalize_inner_path(raw: &str) -> String {
    raw.replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .trim_end_matches('/')
        .to_string()
}

fn should_skip_entry(path: &str) -> bool {
    if path.is_empty() {
        return true;
    }
    let lower = path.to_lowercase();
    lower.starts_with("__macosx/")
        || lower == "__macosx"
        || lower.ends_with("/.ds_store")
        || lower == ".ds_store"
        || lower.ends_with("/thumbs.db")
        || lower == "thumbs.db"
        || lower.ends_with("/desktop.ini")
}

/// List all entries inside a ZIP/CBZ or 7z/CB7 archive WITHOUT extracting contents.
pub fn list_archive_entries(archive_path: &Path) -> Result<Vec<ArchiveEntryInfo>> {
    if is_zip_path(archive_path) {
        list_zip_entries(archive_path)
    } else if is_7z_path(archive_path) {
        list_7z_entries(archive_path)
    } else {
        Err(anyhow!("Unsupported archive format: {}", archive_path.display()))
    }
}

fn list_zip_entries(archive_path: &Path) -> Result<Vec<ArchiveEntryInfo>> {
    let file = File::open(archive_path)
        .with_context(|| format!("Failed to open zip archive {}", archive_path.display()))?;
    let mut archive = zip::ZipArchive::new(file)
        .with_context(|| format!("Invalid zip archive {}", archive_path.display()))?;

    let mut entries = Vec::with_capacity(archive.len());
    for i in 0..archive.len() {
        let entry = archive.by_index_raw(i)?;
        let raw_name = entry.name_raw();
        let is_dir = raw_name.ends_with(b"/") || raw_name.ends_with(b"\\");
        let inner_path = decode_zip_filename(raw_name);
        if should_skip_entry(&inner_path) {
            continue;
        }
        entries.push(ArchiveEntryInfo {
            inner_path,
            is_dir,
            size_bytes: entry.size(),
            raw_index: i,
        });
    }
    Ok(entries)
}

fn list_7z_entries(archive_path: &Path) -> Result<Vec<ArchiveEntryInfo>> {
    let mut file = File::open(archive_path)
        .with_context(|| format!("Failed to open 7z archive {}", archive_path.display()))?;
    let len = file.metadata()?.len();
    let archive = sevenz_rust::Archive::read(&mut file, len, &[])
        .map_err(|e| anyhow!("Failed to read 7z header {}: {}", archive_path.display(), e))?;

    let mut entries = Vec::with_capacity(archive.files.len());
    for (idx, f) in archive.files.iter().enumerate() {
        let inner_path = normalize_inner_path(&f.name);
        if should_skip_entry(&inner_path) {
            continue;
        }
        entries.push(ArchiveEntryInfo {
            inner_path,
            is_dir: f.is_directory,
            size_bytes: f.size,
            raw_index: idx,
        });
    }
    Ok(entries)
}

/// Read an entire archive entry into memory (ideal for covers, subtitles, readmes, comic images).
pub fn read_archive_entry_bytes(archive_path: &Path, target_inner_path: &str) -> Result<Vec<u8>> {
    let target = normalize_inner_path(target_inner_path);
    if is_zip_path(archive_path) {
        let file = File::open(archive_path)?;
        let mut archive = zip::ZipArchive::new(file)?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let name = decode_zip_filename(entry.name_raw());
            if name == target {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                entry.read_to_end(&mut buf)?;
                return Ok(buf);
            }
        }
        Err(anyhow!(
            "Entry '{}' not found in zip {}",
            target,
            archive_path.display()
        ))
    } else if is_7z_path(archive_path) {
        let mut result_bytes: Option<Vec<u8>> = None;
        sevenz_rust::decompress_file_with_extract_fn(archive_path, ".", |entry, reader, _| {
            let name = normalize_inner_path(entry.name());
            if name == target && !entry.is_directory() {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                reader.read_to_end(&mut buf)?;
                result_bytes = Some(buf);
                // Stop scanning once found by returning Ok(false)
                return Ok(false);
            }
            Ok(true)
        })
        .map_err(|e| anyhow!("Failed to read 7z entry '{}': {}", target, e))?;

        result_bytes.ok_or_else(|| {
            anyhow!(
                "Entry '{}' not found in 7z {}",
                target,
                archive_path.display()
            )
        })
    } else {
        Err(anyhow!("Unsupported archive: {}", archive_path.display()))
    }
}

/// Resolve an archive entry into a fast seekable `StreamSource` for HTTP Range audio/PDF/image streaming.
/// - For Stored (uncompressed) ZIP entries: returns `DirectZipSlice` (TRUE zero extraction!).
/// - For Deflated ZIP / 7z entries: extracts on-demand into a bounded LRU disk cache so subsequent
///   HTTP Range seeks on large FLAC/WAV/PDF files are instantaneous without re-decompressing!
pub fn resolve_archive_stream_source(
    archive_path: &Path,
    target_inner_path: &str,
    cache_dir: &Path,
    max_cache_bytes: u64,
) -> Result<StreamSource> {
    let target = normalize_inner_path(target_inner_path);

    // Fast path: check if uncompressed Stored ZIP entry -> direct byte offset streaming!
    if is_zip_path(archive_path) {
        let file = File::open(archive_path)?;
        let mut archive = zip::ZipArchive::new(file)?;
        for i in 0..archive.len() {
            let entry = archive.by_index_raw(i)?;
            let name = decode_zip_filename(entry.name_raw());
            if name == target {
                if entry.compression() == CompressionMethod::Stored && !entry.encrypted() {
                    let data_offset = entry.data_start();
                    let data_len = entry.size();
                    return Ok(StreamSource::DirectZipSlice {
                        archive_path: archive_path.to_path_buf(),
                        data_offset,
                        data_len,
                    });
                }
                break;
            }
        }
    }

    // Check LRU disk cache
    let vfs_cache_dir = cache_dir.join("vfs");
    fs::create_dir_all(&vfs_cache_dir)?;

    let mtime_secs = fs::metadata(archive_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut hasher = Sha256::new();
    hasher.update(archive_path.to_string_lossy().as_bytes());
    hasher.update(b"::");
    hasher.update(target.as_bytes());
    hasher.update(b"::");
    hasher.update(mtime_secs.to_le_bytes());
    let key = hex::encode(hasher.finalize());

    let ext = Path::new(&target)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin");
    let cached_path = vfs_cache_dir.join(format!("{}.{}", key, ext));

    if cached_path.exists() {
        // Touch mtime for LRU freshness (best-effort)
        let _ = touch_file(&cached_path);
        return Ok(StreamSource::FilePath(cached_path));
    }

    // Extract single entry to temporary file, then atomically rename
    let tmp_path = vfs_cache_dir.join(format!("{}.{}.tmp", key, uuid::Uuid::new_v4()));

    if is_zip_path(archive_path) {
        let file = File::open(archive_path)?;
        let mut archive = zip::ZipArchive::new(file)?;
        let mut found = false;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let name = decode_zip_filename(entry.name_raw());
            if name == target {
                let mut out = File::create(&tmp_path)?;
                std::io::copy(&mut entry, &mut out)?;
                out.flush()?;
                found = true;
                break;
            }
        }
        if !found {
            let _ = fs::remove_file(&tmp_path);
            return Err(anyhow!("Entry '{}' not found in zip", target));
        }
    } else if is_7z_path(archive_path) {
        let mut found = false;
        sevenz_rust::decompress_file_with_extract_fn(archive_path, ".", |entry, reader, _| {
            let name = normalize_inner_path(entry.name());
            if name == target && !entry.is_directory() {
                let mut out = File::create(&tmp_path)?;
                std::io::copy(reader, &mut out)?;
                out.flush()?;
                found = true;
                return Ok(false);
            }
            Ok(true)
        })
        .map_err(|e| anyhow!("Failed extracting 7z entry '{}': {}", target, e))?;

        if !found {
            let _ = fs::remove_file(&tmp_path);
            return Err(anyhow!("Entry '{}' not found in 7z", target));
        }
    } else {
        return Err(anyhow!("Unsupported archive format"));
    }

    fs::rename(&tmp_path, &cached_path)?;
    let _ = enforce_cache_limit(&vfs_cache_dir, max_cache_bytes);
    Ok(StreamSource::FilePath(cached_path))
}

/// Read an exact byte range from a `StreamSource`.
pub fn read_stream_range(source: &StreamSource, start: u64, len: u64) -> Result<Vec<u8>> {
    match source {
        StreamSource::FilePath(path) => {
            let mut file = File::open(path)?;
            file.seek(SeekFrom::Start(start))?;
            let mut buf = vec![0u8; len as usize];
            file.read_exact(&mut buf)?;
            Ok(buf)
        }
        StreamSource::DirectZipSlice {
            archive_path,
            data_offset,
            data_len,
        } => {
            if start + len > *data_len {
                return Err(anyhow!("Range exceeds zip slice length"));
            }
            let mut file = File::open(archive_path)?;
            file.seek(SeekFrom::Start(data_offset + start))?;
            let mut buf = vec![0u8; len as usize];
            file.read_exact(&mut buf)?;
            Ok(buf)
        }
    }
}

pub fn stream_source_len(source: &StreamSource) -> Result<u64> {
    match source {
        StreamSource::FilePath(path) => Ok(fs::metadata(path)?.len()),
        StreamSource::DirectZipSlice { data_len, .. } => Ok(*data_len),
    }
}

fn touch_file(path: &Path) -> Result<()> {
    let f = fs::OpenOptions::new().write(true).open(path)?;
    f.set_modified(SystemTime::now())?;
    Ok(())
}

pub fn enforce_cache_limit(cache_dir: &Path, max_bytes: u64) -> Result<()> {
    if max_bytes == 0 || !cache_dir.exists() {
        return Ok(());
    }
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total: u64 = 0;

    for entry in fs::read_dir(cache_dir)? {
        let entry = entry?;
        let meta = entry.metadata()?;
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        total += len;
        files.push((entry.path(), len, mtime));
    }

    if total <= max_bytes {
        return Ok(());
    }

    // Evict oldest files first
    files.sort_by_key(|(_, _, mtime)| *mtime);
    for (path, len, _) in files {
        if total <= max_bytes {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(len);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    #[test]
    fn lists_and_streams_stored_and_deflated_zip() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("RJ01234567.zip");

        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            zw.start_file(
                "audio/track01.wav",
                SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
            )
            .unwrap();
            zw.write_all(b"RIFF0123456789WAVEfmt ").unwrap();

            zw.start_file(
                "lyrics/track01.lrc",
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
            )
            .unwrap();
            zw.write_all(b"[00:01.00]Hello from zip").unwrap();
            zw.finish().unwrap();
        }

        let entries = list_archive_entries(&zip_path).unwrap();
        assert_eq!(entries.len(), 2);

        // Stored entry must resolve to DirectZipSlice (zero extraction!)
        let src = resolve_archive_stream_source(
            &zip_path,
            "audio/track01.wav",
            dir.path(),
            1024 * 1024,
        )
        .unwrap();
        assert!(matches!(src, StreamSource::DirectZipSlice { .. }));
        let slice = read_stream_range(&src, 4, 10).unwrap();
        assert_eq!(&slice, b"0123456789");

        // Deflated entry reads cleanly
        let lrc = read_archive_entry_bytes(&zip_path, "lyrics/track01.lrc").unwrap();
        assert_eq!(lrc, b"[00:01.00]Hello from zip");
    }

    #[test]
    fn decodes_shift_jis_zip_filename() {
        let (sjis_bytes, _, _) = SHIFT_JIS.encode("特典/トラック01.mp3");
        let decoded = decode_zip_filename(&sjis_bytes);
        assert_eq!(decoded, "特典/トラック01.mp3");
    }

    #[test]
    fn lists_and_reads_7z_archive() {
        let dir = tempdir().unwrap();
        let src_dir = dir.path().join("src");
        fs::create_dir_all(src_dir.join("chapter1")).unwrap();
        fs::write(src_dir.join("chapter1/readme.txt"), b"7z content test").unwrap();

        let archive_path = dir.path().join("RJ99887766.7z");
        sevenz_rust::compress_to_path(&src_dir, &archive_path).unwrap();

        let entries = list_archive_entries(&archive_path).unwrap();
        assert!(entries.iter().any(|e| e.inner_path.ends_with("readme.txt")));

        let target = entries
            .iter()
            .find(|e| e.inner_path.ends_with("readme.txt"))
            .unwrap();
        let data = read_archive_entry_bytes(&archive_path, &target.inner_path).unwrap();
        assert_eq!(data, b"7z content test");
    }
}
