use super::{Database, FileStreamRecord};
use crate::models::MountedSubtitle;
use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::params;

impl Database {
    pub fn get_file_record(&self, file_id: i64) -> Result<FileStreamRecord> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, work_id, virtual_path, name, kind, disk_path, archive_path, inner_path
             FROM work_files WHERE id = ?1",
            params![file_id],
            |r| {
                Ok(FileStreamRecord {
                    id: r.get(0)?,
                    work_id: r.get(1)?,
                    virtual_path: r.get(2)?,
                    name: r.get(3)?,
                    kind: r.get(4)?,
                    disk_path: r.get(5)?,
                    archive_path: r.get(6)?,
                    inner_path: r.get(7)?,
                })
            },
        )
        .map_err(|e| anyhow!("File {} not found: {}", file_id, e))
    }

    pub fn save_media_progress(
        &self,
        work_id: i64,
        file_id: i64,
        position: f64,
        increment_play_count: bool,
    ) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let vpath: String = tx.query_row(
            "SELECT virtual_path FROM work_files WHERE id = ?1 AND work_id = ?2",
            params![file_id, work_id],
            |r| r.get(0),
        )?;

        tx.execute(
            "INSERT INTO media_progress (work_id, virtual_path, position, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(work_id, virtual_path) DO UPDATE SET
                position = excluded.position,
                updated_at = excluded.updated_at",
            params![work_id, vpath, position, now],
        )?;

        let play_inc = if increment_play_count { 1 } else { 0 };
        tx.execute(
            "UPDATE works SET
                last_played_at = ?1,
                last_track_vpath = ?2,
                last_position_sec = ?3,
                play_count = play_count + ?4,
                progress_status = CASE WHEN progress_status = 'unplayed' THEN 'in_progress' ELSE progress_status END,
                updated_at = ?1
             WHERE id = ?5",
            params![now, vpath, position, play_inc, work_id],
        )?;

        tx.commit()?;
        Ok(())
    }

    pub fn record_work_launch(&self, work_id: i64) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE works SET
                last_played_at = ?1,
                play_count = play_count + 1,
                progress_status = CASE WHEN progress_status = 'unplayed' THEN 'in_progress' ELSE progress_status END,
                updated_at = ?1
             WHERE id = ?2",
            params![now, work_id],
        )?;
        Ok(())
    }

    // --- Persistent Mounted Subtitles ---

    pub fn upsert_mounted_subtitle(
        &self,
        work_key: &str,
        track_vpath: &str,
        subtitle_path: &str,
        subtitle_name: &str,
    ) -> Result<MountedSubtitle> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO mounted_subtitles (work_key, track_vpath, subtitle_path, subtitle_name, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(work_key, track_vpath) DO UPDATE SET
                subtitle_path = excluded.subtitle_path,
                subtitle_name = excluded.subtitle_name,
                created_at = excluded.created_at",
            params![work_key, track_vpath, subtitle_path, subtitle_name, now],
        )?;
        Ok(MountedSubtitle {
            work_key: work_key.to_string(),
            track_vpath: track_vpath.to_string(),
            subtitle_path: subtitle_path.to_string(),
            subtitle_name: subtitle_name.to_string(),
        })
    }

    pub fn remove_mounted_subtitle(&self, work_key: &str, track_vpath: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM mounted_subtitles WHERE work_key = ?1 AND track_vpath = ?2",
            params![work_key, track_vpath],
        )?;
        Ok(())
    }

    pub fn list_mounted_subtitles(&self, work_key: &str) -> Result<Vec<MountedSubtitle>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT work_key, track_vpath, subtitle_path, subtitle_name
             FROM mounted_subtitles WHERE work_key = ?1 ORDER BY track_vpath ASC",
        )?;
        let rows = stmt
            .query_map(params![work_key], |r| {
                Ok(MountedSubtitle {
                    work_key: r.get(0)?,
                    track_vpath: r.get(1)?,
                    subtitle_path: r.get(2)?,
                    subtitle_name: r.get(3)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}
