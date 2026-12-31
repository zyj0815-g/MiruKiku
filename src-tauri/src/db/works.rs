use super::Database;
use crate::models::{MediaEntry, WorkDetail, WorkListResponse, WorkQuery, WorkSummary};
use anyhow::{anyhow, Result};
use rand::seq::SliceRandom;
use rusqlite::{params, OptionalExtension};
use std::collections::{HashMap, HashSet};

impl Database {
    pub fn delete_work(&self, work_id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM works WHERE id = ?1", params![work_id])?;
        Ok(())
    }

    pub fn list_works(
        &self,
        query: &WorkQuery,
        media_base_url: &str,
        media_token: &str,
    ) -> Result<WorkListResponse> {
        let conn = self.conn.lock().unwrap();
        let all_works = Self::load_unified_works(&conn, media_base_url, media_token)?;

        let search_trimmed = query
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let search_lower = search_trimmed.map(|s| s.to_lowercase());

        // Match filenames inside local works & archives, plus local notes, via SQLite LIKE
        let mut local_extra_search_hits: HashSet<i64> = HashSet::new();
        if let Some(st) = search_trimmed {
            let pattern = format!("%{}%", st);
            if let Ok(mut stmt) =
                conn.prepare("SELECT DISTINCT work_id FROM work_files WHERE name LIKE ?1")
            {
                if let Ok(rows) = stmt.query_map(params![pattern], |r| r.get::<_, i64>(0)) {
                    for id in rows.flatten() {
                        local_extra_search_hits.insert(id);
                    }
                }
            }
            if let Ok(mut stmt) =
                conn.prepare("SELECT id FROM works WHERE COALESCE(notes, '') LIKE ?1")
            {
                if let Ok(rows) = stmt.query_map(params![pattern], |r| r.get::<_, i64>(0)) {
                    for id in rows.flatten() {
                        local_extra_search_hits.insert(id);
                    }
                }
            }
        }

        let mut filtered: Vec<WorkSummary> = all_works
            .into_iter()
            .filter(|w| {
                if let Some(needle) = search_lower.as_deref() {
                    let hit = w.title.to_lowercase().contains(needle)
                        || w.original_title
                            .as_deref()
                            .is_some_and(|s| s.to_lowercase().contains(needle))
                        || w.work_code
                            .as_deref()
                            .is_some_and(|s| s.to_lowercase().contains(needle))
                        || w.circle_name
                            .as_deref()
                            .is_some_and(|s| s.to_lowercase().contains(needle))
                        || w.cvs.iter().any(|c| c.to_lowercase().contains(needle))
                        || w.tags.iter().any(|t| t.to_lowercase().contains(needle))
                        || (!w.is_cloud_only && local_extra_search_hits.contains(&w.id));
                    if !hit {
                        return false;
                    }
                }
                if let Some(wt) = query.work_type.as_deref() {
                    if !wt.is_empty() && wt != "all" && w.work_type != wt {
                        return false;
                    }
                }
                if let Some(cv) = query.cv.as_deref() {
                    if !cv.is_empty() && !w.cvs.iter().any(|c| c == cv) {
                        return false;
                    }
                }
                if let Some(circle) = query.circle.as_deref() {
                    if !circle.is_empty() && w.circle_name.as_deref() != Some(circle) {
                        return false;
                    }
                }
                if let Some(tag) = query.tag.as_deref() {
                    if !tag.is_empty() && !w.tags.iter().any(|t| t == tag) {
                        return false;
                    }
                }
                if let Some(age) = query.age_rating.as_deref() {
                    if !age.is_empty() && age != "all_ages_filter" && w.age_rating != age {
                        return false;
                    }
                }
                if let Some(status) = query.progress_status.as_deref() {
                    if !status.is_empty() && status != "all" && w.progress_status != status {
                        return false;
                    }
                }
                if let Some(min_r) = query.min_rating {
                    if min_r > 0 && w.user_rating < min_r {
                        return false;
                    }
                }
                if let Some(cid) = query.collection_id {
                    if !w.collections.contains(&cid) {
                        return false;
                    }
                }
                if let Some(src) = query.source_type.as_deref() {
                    match src {
                        "" | "all" => {}
                        "local_only" => {
                            if w.is_cloud_only {
                                return false;
                            }
                        }
                        "cloud_only" => {
                            if !w.is_cloud_only {
                                return false;
                            }
                        }
                        "local" => {
                            if w.is_cloud_only || w.source_type != "local" {
                                return false;
                            }
                        }
                        other => {
                            if w.source_type != other {
                                return false;
                            }
                        }
                    }
                }
                if let Some(true) = query.has_subtitles {
                    if !w.has_subtitles {
                        return false;
                    }
                }
                if let Some(true) = query.is_archive {
                    if !w.is_archive {
                        return false;
                    }
                }
                if let Some(true) = query.only_recent {
                    if w.last_played_at.is_none() {
                        return false;
                    }
                }
                true
            })
            .collect();

        let total = filtered.len() as i64;
        let desc = query.sort_dir.as_deref() != Some("asc");

        match query.sort_by.as_deref() {
            Some("random") => {
                let mut rng = rand::thread_rng();
                filtered.shuffle(&mut rng);
            }
            Some("release_date") => {
                filtered.sort_by(|a, b| {
                    let ord = a
                        .release_date
                        .as_deref()
                        .unwrap_or("")
                        .cmp(b.release_date.as_deref().unwrap_or(""));
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
                });
            }
            Some("last_played_at") => {
                filtered.sort_by(|a, b| {
                    let ord = a
                        .last_played_at
                        .as_deref()
                        .unwrap_or("")
                        .cmp(b.last_played_at.as_deref().unwrap_or(""));
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
                });
            }
            Some("user_rating") => {
                filtered.sort_by(|a, b| {
                    let ord = a.user_rating.cmp(&b.user_rating);
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| {
                        b.dlsite_rating
                            .unwrap_or(0.0)
                            .partial_cmp(&a.dlsite_rating.unwrap_or(0.0))
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                });
            }
            Some("dlsite_rating") => {
                filtered.sort_by(|a, b| {
                    let ord = a
                        .dlsite_rating
                        .unwrap_or(0.0)
                        .partial_cmp(&b.dlsite_rating.unwrap_or(0.0))
                        .unwrap_or(std::cmp::Ordering::Equal);
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
                });
            }
            Some("work_code") => {
                filtered.sort_by(|a, b| {
                    let ka = a.work_code.as_deref().unwrap_or(&a.title);
                    let kb = b.work_code.as_deref().unwrap_or(&b.title);
                    let ord = ka.to_lowercase().cmp(&kb.to_lowercase());
                    if desc { ord.reverse() } else { ord }
                });
            }
            Some("title") => {
                filtered.sort_by(|a, b| {
                    let ord = a.title.to_lowercase().cmp(&b.title.to_lowercase());
                    if desc { ord.reverse() } else { ord }
                });
            }
            _ => {
                filtered.sort_by(|a, b| {
                    let ord = a.created_at.cmp(&b.created_at);
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
                });
            }
        }

        let limit = query.limit.unwrap_or(200).clamp(1, 1000) as usize;
        let offset = query.offset.unwrap_or(0).max(0) as usize;
        let items = filtered
            .into_iter()
            .skip(offset)
            .take(limit)
            .collect();

        Ok(WorkListResponse { items, total })
    }

    pub fn get_work_detail(
        &self,
        work_id: i64,
        media_base_url: &str,
        media_token: &str,
    ) -> Result<WorkDetail> {
        let conn = self.conn.lock().unwrap();
        let (mut summary, description, notes, launch_target, samples_json, last_track_vpath) = conn
            .query_row(
                "SELECT
                    id, root_id, work_code, source_type, title, original_title,
                    work_type, dlsite_work_type, circle_name, circle_id, series_name,
                    age_rating, release_date, cover_path, source_path, is_archive,
                    archive_format, has_subtitles, audio_count, image_count, pdf_count,
                    game_exe_count, total_duration_sec, total_size_bytes, dlsite_rating,
                    dlsite_review_count, user_rating, progress_status, play_count,
                    last_played_at, last_track_vpath, last_position_sec, metadata_scraped,
                    created_at, updated_at, description, notes, launch_target, sample_images_json,
                    title_locked
                 FROM works WHERE id = ?1",
                params![work_id],
                |row| {
                    let id: i64 = row.get(0)?;
                    let cover_path: Option<String> = row.get(13)?;
                    let updated_at: String = row.get(34)?;
                    let cover_url = cover_path.as_ref().map(|_| {
                        format!(
                            "{}/media/cover/{}?token={}&v={}",
                            media_base_url,
                            id,
                            media_token,
                            urlencoding::encode(&updated_at)
                        )
                    });
                    let last_track_vpath: Option<String> = row.get(30)?;
                    Ok((
                        WorkSummary {
                            id,
                            root_id: row.get(1)?,
                            work_code: row.get(2)?,
                            source_type: row.get(3)?,
                            title: row.get(4)?,
                            original_title: row.get(5)?,
                            work_type: row.get(6)?,
                            dlsite_work_type: row.get(7)?,
                            circle_name: row.get(8)?,
                            circle_id: row.get(9)?,
                            series_name: row.get(10)?,
                            age_rating: row.get(11)?,
                            release_date: row.get(12)?,
                            cover_url,
                            source_path: row.get(14)?,
                            is_archive: row.get::<_, i64>(15)? != 0,
                            archive_format: row.get(16)?,
                            has_subtitles: row.get::<_, i64>(17)? != 0,
                            audio_count: row.get(18)?,
                            image_count: row.get(19)?,
                            pdf_count: row.get(20)?,
                            game_exe_count: row.get(21)?,
                            total_duration_sec: row.get(22)?,
                            total_size_bytes: row.get(23)?,
                            dlsite_rating: row.get(24)?,
                            dlsite_review_count: row.get(25)?,
                            user_rating: row.get(26)?,
                            progress_status: row.get(27)?,
                            play_count: row.get(28)?,
                            last_played_at: row.get(29)?,
                            last_track_id: None,
                            last_position_sec: row.get(31)?,
                            metadata_scraped: row.get::<_, i64>(32)? != 0,
                            title_locked: row.get::<_, i64>(39)? != 0,
                            created_at: row.get(33)?,
                            updated_at,
                            cvs: Vec::new(),
                            tags: Vec::new(),
                            collections: Vec::new(),
                            is_cloud_only: false,
                        },
                        row.get::<_, Option<String>>(35)?,
                        row.get::<_, String>(36)?,
                        row.get::<_, Option<String>>(37)?,
                        row.get::<_, String>(38)?,
                        last_track_vpath,
                    ))
                },
            )
            .map_err(|e| anyhow!("Work {} not found: {}", work_id, e))?;

        summary.cvs = Self::load_work_cvs(&conn, work_id)?;
        summary.tags = Self::load_work_tags(&conn, work_id)?;
        summary.collections = Self::load_work_collections(&conn, work_id)?;

        if let Some(code) = summary.work_code.as_deref() {
            let upper = code.trim().to_uppercase();
            if let Some(p_opt) = conn
                .query_row(
                    "SELECT age_rating, circle_name, cvs_json, tags_json
                     FROM dlsite_purchases WHERE UPPER(work_code) = ?1",
                    params![upper],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, Option<String>>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                        ))
                    },
                )
                .optional()?
            {
                let (p_age, p_circle, p_cvs_json, p_tags_json) = p_opt;
                if summary.age_rating == "unknown" && p_age != "unknown" {
                    summary.age_rating = p_age;
                }
                if summary
                    .circle_name
                    .as_deref()
                    .map(|s| s.trim().is_empty())
                    .unwrap_or(true)
                {
                    if let Some(c) = p_circle.filter(|s| !s.trim().is_empty()) {
                        summary.circle_name = Some(c);
                    }
                }
                if summary.cvs.is_empty() {
                    summary.cvs = serde_json::from_str(&p_cvs_json).unwrap_or_default();
                }
                if summary.tags.is_empty() {
                    summary.tags = serde_json::from_str(&p_tags_json).unwrap_or_default();
                }
            }
        }

        let illustrators = Self::load_work_creators(&conn, work_id, "illustrator")?;
        let scenarios = Self::load_work_creators(&conn, work_id, "scenario")?;

        let sample_paths: Vec<String> = serde_json::from_str(&samples_json).unwrap_or_default();
        let sample_images: Vec<String> = sample_paths
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                if p.starts_with("http://") || p.starts_with("https://") {
                    p.clone()
                } else {
                    format!(
                        "{}/media/sample/{}/{}?token={}",
                        media_base_url, work_id, idx, media_token
                    )
                }
            })
            .collect();

        // Load per-file progress map
        let mut progress_map: HashMap<String, f64> = HashMap::new();
        {
            let mut pstmt = conn.prepare(
                "SELECT virtual_path, position FROM media_progress WHERE work_id = ?1",
            )?;
            let rows = pstmt.query_map(params![work_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?))
            })?;
            for row in rows.flatten() {
                progress_map.insert(row.0, row.1);
            }
        }

        // Load mounted subtitles for this work (preferring work_code, falling back to local:<id>)
        let mut mounted_map: HashMap<String, (String, String)> = HashMap::new();
        {
            let local_key = format!("local:{}", work_id);
            let mut mstmt = conn.prepare(
                "SELECT track_vpath, subtitle_path, subtitle_name FROM mounted_subtitles WHERE work_key = ?1",
            )?;
            for row in mstmt
                .query_map(params![local_key], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .flatten()
            {
                mounted_map.insert(row.0, (row.1, row.2));
            }
            if let Some(code) = summary.work_code.as_deref() {
                let upper = code.trim().to_uppercase();
                if !upper.is_empty() {
                    for row in mstmt
                        .query_map(params![upper], |r| {
                            Ok((
                                r.get::<_, String>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                            ))
                        })?
                        .flatten()
                    {
                        mounted_map.insert(row.0, (row.1, row.2));
                    }
                }
            }
        }

        let mut fstmt = conn.prepare(
            "SELECT id, work_id, virtual_path, name, parent_path, is_dir, is_archive_container,
                    archive_path, inner_path, kind, size_bytes, duration_sec, audio_format,
                    sample_rate, bitrate_kbps, matched_subtitle_id
             FROM work_files WHERE work_id = ?1",
        )?;
        let mut files: Vec<MediaEntry> = fstmt
            .query_map(params![work_id], |row| {
                let id: i64 = row.get(0)?;
                let virtual_path: String = row.get(2)?;
                let is_dir = row.get::<_, i64>(5)? != 0;
                let is_archive_container = row.get::<_, i64>(6)? != 0;
                let kind: String = row.get(9)?;
                let media_url = if !is_dir && !is_archive_container {
                    Some(format!(
                        "{}/media/file/{}?token={}",
                        media_base_url, id, media_token
                    ))
                } else {
                    None
                };
                let last_position = *progress_map.get(&virtual_path).unwrap_or(&0.0);
                let mounted = mounted_map.get(&virtual_path);
                Ok(MediaEntry {
                    id,
                    work_id: row.get(1)?,
                    virtual_path,
                    name: row.get(3)?,
                    parent_path: row.get(4)?,
                    is_dir,
                    is_archive_container,
                    archive_path: row.get(7)?,
                    inner_path: row.get(8)?,
                    kind,
                    size_bytes: row.get(10)?,
                    duration_sec: row.get(11)?,
                    audio_format: row.get(12)?,
                    sample_rate: row.get(13)?,
                    bitrate_kbps: row.get(14)?,
                    matched_subtitle_id: row.get(15)?,
                    media_url,
                    last_position,
                    mounted_subtitle_path: mounted.map(|m| m.0.clone()),
                    mounted_subtitle_name: mounted.map(|m| m.1.clone()),
                    remote_work_code: None,
                    remote_optimized_name: None,
                    remote_revision: None,
                    is_scrambled: false,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        // Natural sort: directories & archive containers first, then natural filename order!
        files.sort_by(|a, b| {
            let a_folder = a.is_dir || a.is_archive_container;
            let b_folder = b.is_dir || b.is_archive_container;
            b_folder
                .cmp(&a_folder)
                .then_with(|| natord::compare_ignore_case(&a.virtual_path, &b.virtual_path))
        });

        if let Some(vp) = last_track_vpath {
            summary.last_track_id = files
                .iter()
                .find(|f| f.virtual_path == vp)
                .map(|f| f.id);
        }

        Ok(WorkDetail {
            summary,
            description,
            notes,
            launch_target,
            sample_images,
            illustrators,
            scenarios,
            files,
        })
    }

    pub fn get_work_cover_path(&self, work_id: i64) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let path = conn
            .query_row(
                "SELECT cover_path FROM works WHERE id = ?1",
                params![work_id],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional()?
            .flatten();
        Ok(path)
    }

    pub fn get_work_sample_path(&self, work_id: i64, index: usize) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let json: Option<String> = conn
            .query_row(
                "SELECT sample_images_json FROM works WHERE id = ?1",
                params![work_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(j) = json {
            let list: Vec<String> = serde_json::from_str(&j).unwrap_or_default();
            Ok(list.get(index).cloned())
        } else {
            Ok(None)
        }
    }

    pub fn get_work_code_and_path(&self, work_id: i64) -> Result<(Option<String>, String)> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT work_code, source_path FROM works WHERE id = ?1",
            params![work_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| anyhow!("Work {} not found: {}", work_id, e))
    }
}
