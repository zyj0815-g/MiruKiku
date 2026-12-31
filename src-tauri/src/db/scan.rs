use super::{Database, ScannedWorkInsert};
use crate::models::LibraryRoot;
use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use std::collections::HashMap;
use std::path::Path;

impl Database {
    /// Recompute `works.total_duration_sec` for all existing local works from `work_files`
    /// using deduplicated single-copy audio duration rules. Archive works are forced to 0.
    pub fn recalculate_all_audio_durations(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT id, is_archive, total_duration_sec FROM works")?;
        let works: Vec<(i64, i64, f64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut file_stmt = conn.prepare(
            "SELECT name, parent_path, audio_format, duration_sec
             FROM work_files
             WHERE work_id = ?1 AND is_dir = 0 AND kind = 'audio'
               AND disk_path IS NOT NULL AND duration_sec IS NOT NULL AND duration_sec > 0",
        )?;

        for (work_id, is_archive, old_dur) in works {
            let effective = if is_archive != 0 {
                0.0
            } else {
                let rows: Vec<(String, String, Option<String>, f64)> = file_stmt
                    .query_map(params![work_id], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                    })?
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                let inputs: Vec<crate::scanner::AudioTrackDurationInput<'_>> = rows
                    .iter()
                    .map(|(n, p, f, d)| crate::scanner::AudioTrackDurationInput {
                        name: n.as_str(),
                        parent_path: p.as_str(),
                        audio_format: f.as_deref(),
                        duration_sec: *d,
                    })
                    .collect();
                crate::scanner::compute_effective_audio_duration(&inputs)
            };
            if (old_dur - effective).abs() > 0.05 {
                conn.execute(
                    "UPDATE works SET total_duration_sec = ?1 WHERE id = ?2",
                    params![effective, work_id],
                )?;
            }
        }
        Ok(())
    }

    pub fn add_library_root(&self, path: &str, name: Option<String>) -> Result<LibraryRoot> {
        let now = Utc::now().to_rfc3339();
        let display_name = name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
            Path::new(path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(path)
                .to_string()
        });
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO library_roots (path, name, created_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET name = excluded.name",
            params![path, display_name, now],
        )?;
        let root = conn.query_row(
            "SELECT r.id, r.path, r.name,
                    (SELECT COUNT(*) FROM works w WHERE w.root_id = r.id) AS work_count,
                    r.last_scanned_at, r.created_at
             FROM library_roots r WHERE r.path = ?1",
            params![path],
            |row| {
                Ok(LibraryRoot {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    name: row.get(2)?,
                    work_count: row.get(3)?,
                    last_scanned_at: row.get(4)?,
                    created_at: row.get(5)?,
                })
            },
        )?;
        Ok(root)
    }

    pub fn list_library_roots(&self) -> Result<Vec<LibraryRoot>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT r.id, r.path, r.name,
                    (SELECT COUNT(*) FROM works w WHERE w.root_id = r.id) AS work_count,
                    r.last_scanned_at, r.created_at
             FROM library_roots r ORDER BY r.created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(LibraryRoot {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    name: row.get(2)?,
                    work_count: row.get(3)?,
                    last_scanned_at: row.get(4)?,
                    created_at: row.get(5)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_library_root(&self, root_id: i64) -> Result<LibraryRoot> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT r.id, r.path, r.name,
                    (SELECT COUNT(*) FROM works w WHERE w.root_id = r.id) AS work_count,
                    r.last_scanned_at, r.created_at
             FROM library_roots r WHERE r.id = ?1",
            params![root_id],
            |row| {
                Ok(LibraryRoot {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    name: row.get(2)?,
                    work_count: row.get(3)?,
                    last_scanned_at: row.get(4)?,
                    created_at: row.get(5)?,
                })
            },
        )
        .map_err(|e| anyhow!("Library root {} not found: {}", root_id, e))
    }

    pub fn remove_library_root(&self, root_id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM library_roots WHERE id = ?1", params![root_id])?;
        Ok(())
    }

    pub fn mark_root_scanned(&self, root_id: i64) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE library_roots SET last_scanned_at = ?1 WHERE id = ?2",
            params![now, root_id],
        )?;
        Ok(())
    }

    /// Upsert a scanned work and its complete virtual file tree in a single transaction.
    /// Returns `(work_id, is_new)`.
    pub fn upsert_scanned_work(&self, item: &ScannedWorkInsert) -> Result<(i64, bool)> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let existing: Option<(i64, i64, i64, Option<String>, Option<String>)> = tx
            .query_row(
                "SELECT id, metadata_scraped, metadata_manual, cover_path, launch_target
                 FROM works WHERE source_path = ?1",
                params![item.source_path],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?;

        let (work_id, is_new) = if let Some((id, scraped, manual, old_cover, old_launch)) = existing
        {
            let keep_meta = scraped != 0 || manual != 0;
            let next_cover = if old_cover.is_some() {
                old_cover
            } else {
                item.cover_path.clone()
            };
            let next_launch = old_launch.or_else(|| item.default_launch_target.clone());

            if keep_meta {
                tx.execute(
                    "UPDATE works SET
                        root_id = ?1,
                        work_code = COALESCE(work_code, ?2),
                        is_archive = ?3,
                        archive_format = ?4,
                        cover_path = ?5,
                        has_subtitles = ?6,
                        audio_count = ?7,
                        image_count = ?8,
                        pdf_count = ?9,
                        game_exe_count = ?10,
                        total_duration_sec = ?11,
                        total_size_bytes = ?12,
                        launch_target = ?13,
                        updated_at = ?14
                     WHERE id = ?15",
                    params![
                        item.root_id,
                        item.work_code,
                        item.is_archive as i64,
                        item.archive_format,
                        next_cover,
                        item.has_subtitles as i64,
                        item.audio_count,
                        item.image_count,
                        item.pdf_count,
                        item.game_exe_count,
                        item.total_duration_sec,
                        item.total_size_bytes,
                        next_launch,
                        now,
                        id
                    ],
                )?;
            } else {
                tx.execute(
                    "UPDATE works SET
                        root_id = ?1,
                        work_code = ?2,
                        source_type = ?3,
                        title = CASE WHEN title_locked != 0 THEN title ELSE ?4 END,
                        work_type = ?5,
                        circle_name = COALESCE(circle_name, ?6),
                        is_archive = ?7,
                        archive_format = ?8,
                        cover_path = ?9,
                        has_subtitles = ?10,
                        audio_count = ?11,
                        image_count = ?12,
                        pdf_count = ?13,
                        game_exe_count = ?14,
                        total_duration_sec = ?15,
                        total_size_bytes = ?16,
                        launch_target = ?17,
                        updated_at = ?18
                     WHERE id = ?19",
                    params![
                        item.root_id,
                        item.work_code,
                        item.source_type,
                        item.title,
                        item.work_type,
                        item.inferred_circle,
                        item.is_archive as i64,
                        item.archive_format,
                        next_cover,
                        item.has_subtitles as i64,
                        item.audio_count,
                        item.image_count,
                        item.pdf_count,
                        item.game_exe_count,
                        item.total_duration_sec,
                        item.total_size_bytes,
                        next_launch,
                        now,
                        id
                    ],
                )?;
            }
            (id, false)
        } else {
            tx.execute(
                "INSERT INTO works (
                    root_id, work_code, source_type, title, work_type, circle_name,
                    source_path, is_archive, archive_format, cover_path, has_subtitles,
                    audio_count, image_count, pdf_count, game_exe_count,
                    total_duration_sec, total_size_bytes, launch_target,
                    created_at, updated_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11,
                    ?12, ?13, ?14, ?15,
                    ?16, ?17, ?18,
                    ?19, ?20
                )",
                params![
                    item.root_id,
                    item.work_code,
                    item.source_type,
                    item.title,
                    item.work_type,
                    item.inferred_circle,
                    item.source_path,
                    item.is_archive as i64,
                    item.archive_format,
                    item.cover_path,
                    item.has_subtitles as i64,
                    item.audio_count,
                    item.image_count,
                    item.pdf_count,
                    item.game_exe_count,
                    item.total_duration_sec,
                    item.total_size_bytes,
                    item.default_launch_target,
                    now,
                    now
                ],
            )?;
            (tx.last_insert_rowid(), true)
        };

        // Replace virtual file tree (progress is keyed by virtual_path in media_progress, so preserved!)
        tx.execute("DELETE FROM work_files WHERE work_id = ?1", params![work_id])?;

        let mut vpath_to_id: HashMap<String, i64> = HashMap::with_capacity(item.files.len());
        {
            let mut insert_stmt = tx.prepare(
                "INSERT INTO work_files (
                    work_id, virtual_path, name, parent_path, is_dir, is_archive_container,
                    disk_path, archive_path, inner_path, kind, size_bytes,
                    duration_sec, audio_format, sample_rate, bitrate_kbps
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            )?;

            for f in &item.files {
                insert_stmt.execute(params![
                    work_id,
                    f.virtual_path,
                    f.name,
                    f.parent_path,
                    f.is_dir as i64,
                    f.is_archive_container as i64,
                    f.disk_path,
                    f.archive_path,
                    f.inner_path,
                    f.kind,
                    f.size_bytes,
                    f.duration_sec,
                    f.audio_format,
                    f.sample_rate,
                    f.bitrate_kbps
                ])?;
                vpath_to_id.insert(f.virtual_path.clone(), tx.last_insert_rowid());
            }
        }

        // Link matched subtitles to audio entries
        {
            let mut link_stmt = tx.prepare(
                "UPDATE work_files SET matched_subtitle_id = ?1 WHERE id = ?2",
            )?;
            for (audio_vp, sub_vp) in &item.subtitle_matches {
                if let (Some(&audio_id), Some(&sub_id)) =
                    (vpath_to_id.get(audio_vp), vpath_to_id.get(sub_vp))
                {
                    link_stmt.execute(params![sub_id, audio_id])?;
                }
            }
        }

        tx.commit()?;
        Ok((work_id, is_new))
    }
}
