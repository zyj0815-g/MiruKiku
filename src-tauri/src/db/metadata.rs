use super::{Database, MetadataFetchTarget, ScrapedMetadataUpdate};
use crate::models::WorkMetadataPatch;
use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::params;
use std::collections::HashSet;

impl Database {
    pub fn apply_scraped_metadata(
        &self,
        work_id: i64,
        meta: &ScrapedMetadataUpdate,
    ) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let samples_json = serde_json::to_string(&meta.sample_images)?;
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        tx.execute(
            "UPDATE works SET
                source_type = 'dlsite',
                title = CASE WHEN title_locked != 0 THEN title ELSE ?1 END,
                original_title = COALESCE(NULLIF(original_title, ''), NULLIF(?2, ''), ?1),
                dlsite_work_type = ?3,
                work_type = COALESCE(?4, work_type),
                circle_name = ?5,
                circle_id = ?6,
                series_name = ?7,
                age_rating = ?8,
                release_date = ?9,
                description = ?10,
                cover_path = COALESCE(?11, cover_path),
                sample_images_json = ?12,
                dlsite_rating = ?13,
                dlsite_review_count = ?14,
                metadata_scraped = 1,
                updated_at = ?15
             WHERE id = ?16",
            params![
                meta.title,
                meta.original_title,
                meta.dlsite_work_type,
                meta.work_type_override,
                meta.circle_name,
                meta.circle_id,
                meta.series_name,
                meta.age_rating,
                meta.release_date,
                meta.description,
                meta.cover_path,
                samples_json,
                meta.dlsite_rating,
                meta.dlsite_review_count,
                now,
                work_id
            ],
        )?;

        tx.execute("DELETE FROM work_cvs WHERE work_id = ?1", params![work_id])?;
        for cv in &meta.cvs {
            let trimmed = cv.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT OR IGNORE INTO work_cvs (work_id, name) VALUES (?1, ?2)",
                    params![work_id, trimmed],
                )?;
            }
        }

        tx.execute("DELETE FROM work_tags WHERE work_id = ?1", params![work_id])?;
        for tag in &meta.tags {
            let trimmed = tag.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT OR IGNORE INTO work_tags (work_id, name) VALUES (?1, ?2)",
                    params![work_id, trimmed],
                )?;
            }
        }

        tx.execute(
            "DELETE FROM work_creators WHERE work_id = ?1",
            params![work_id],
        )?;
        for ill in &meta.illustrators {
            let trimmed = ill.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT OR IGNORE INTO work_creators (work_id, role, name) VALUES (?1, 'illustrator', ?2)",
                    params![work_id, trimmed],
                )?;
            }
        }
        for sc in &meta.scenarios {
            let trimmed = sc.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT OR IGNORE INTO work_creators (work_id, role, name) VALUES (?1, 'scenario', ?2)",
                    params![work_id, trimmed],
                )?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn update_work_metadata(&self, work_id: i64, patch: &WorkMetadataPatch) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        if let Some(v) = &patch.title {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "UPDATE works SET
                        original_title = COALESCE(NULLIF(original_title, ''), title),
                        title = ?1,
                        title_locked = 1,
                        metadata_manual = 1,
                        updated_at = ?2
                     WHERE id = ?3 AND title != ?1",
                    params![trimmed, now, work_id],
                )?;
            }
        }
        if let Some(v) = &patch.work_code {
            let clean = v.trim().to_uppercase();
            let code_opt = if clean.is_empty() { None } else { Some(clean) };
            tx.execute(
                "UPDATE works SET work_code = ?1, updated_at = ?2 WHERE id = ?3",
                params![code_opt, now, work_id],
            )?;
        }
        if let Some(v) = &patch.source_type {
            tx.execute(
                "UPDATE works SET source_type = ?1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = &patch.work_type {
            tx.execute(
                "UPDATE works SET work_type = ?1, metadata_manual = 1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = &patch.circle_name {
            let clean = v.trim();
            let opt = if clean.is_empty() { None } else { Some(clean) };
            tx.execute(
                "UPDATE works SET circle_name = ?1, metadata_manual = 1, updated_at = ?2 WHERE id = ?3",
                params![opt, now, work_id],
            )?;
        }
        if let Some(v) = &patch.series_name {
            let clean = v.trim();
            let opt = if clean.is_empty() { None } else { Some(clean) };
            tx.execute(
                "UPDATE works SET series_name = ?1, updated_at = ?2 WHERE id = ?3",
                params![opt, now, work_id],
            )?;
        }
        if let Some(v) = &patch.age_rating {
            tx.execute(
                "UPDATE works SET age_rating = ?1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = &patch.release_date {
            let clean = v.trim();
            let opt = if clean.is_empty() { None } else { Some(clean) };
            tx.execute(
                "UPDATE works SET release_date = ?1, updated_at = ?2 WHERE id = ?3",
                params![opt, now, work_id],
            )?;
        }
        if let Some(v) = &patch.description {
            tx.execute(
                "UPDATE works SET description = ?1, metadata_manual = 1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = &patch.notes {
            tx.execute(
                "UPDATE works SET notes = ?1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = patch.user_rating {
            let clamped = v.clamp(0, 5);
            tx.execute(
                "UPDATE works SET user_rating = ?1, updated_at = ?2 WHERE id = ?3",
                params![clamped, now, work_id],
            )?;
        }
        if let Some(v) = &patch.progress_status {
            tx.execute(
                "UPDATE works SET progress_status = ?1, updated_at = ?2 WHERE id = ?3",
                params![v, now, work_id],
            )?;
        }
        if let Some(v) = &patch.launch_target {
            let clean = v.trim();
            let opt = if clean.is_empty() { None } else { Some(clean) };
            tx.execute(
                "UPDATE works SET launch_target = ?1, updated_at = ?2 WHERE id = ?3",
                params![opt, now, work_id],
            )?;
        }
        if let Some(cvs) = &patch.cvs {
            tx.execute("DELETE FROM work_cvs WHERE work_id = ?1", params![work_id])?;
            for cv in cvs {
                let t = cv.trim();
                if !t.is_empty() {
                    tx.execute(
                        "INSERT OR IGNORE INTO work_cvs (work_id, name) VALUES (?1, ?2)",
                        params![work_id, t],
                    )?;
                }
            }
        }
        if let Some(tags) = &patch.tags {
            tx.execute("DELETE FROM work_tags WHERE work_id = ?1", params![work_id])?;
            for tag in tags {
                let t = tag.trim();
                if !t.is_empty() {
                    tx.execute(
                        "INSERT OR IGNORE INTO work_tags (work_id, name) VALUES (?1, ?2)",
                        params![work_id, t],
                    )?;
                }
            }
        }
        if let Some(illustrators) = &patch.illustrators {
            tx.execute(
                "DELETE FROM work_creators WHERE work_id = ?1 AND role = 'illustrator'",
                params![work_id],
            )?;
            for name in illustrators {
                let t = name.trim();
                if !t.is_empty() {
                    tx.execute(
                        "INSERT OR IGNORE INTO work_creators (work_id, role, name) VALUES (?1, 'illustrator', ?2)",
                        params![work_id, t],
                    )?;
                }
            }
        }
        if let Some(scenarios) = &patch.scenarios {
            tx.execute(
                "DELETE FROM work_creators WHERE work_id = ?1 AND role = 'scenario'",
                params![work_id],
            )?;
            for name in scenarios {
                let t = name.trim();
                if !t.is_empty() {
                    tx.execute(
                        "INSERT OR IGNORE INTO work_creators (work_id, role, name) VALUES (?1, 'scenario', ?2)",
                        params![work_id, t],
                    )?;
                }
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn update_work_title(&self, work_id: i64, title: Option<&str>) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let changed = match title.map(str::trim).filter(|s| !s.is_empty()) {
            Some(trimmed) => conn.execute(
                "UPDATE works SET
                    original_title = COALESCE(NULLIF(original_title, ''), title),
                    title = ?1,
                    title_locked = 1,
                    metadata_manual = 1,
                    updated_at = ?2
                 WHERE id = ?3",
                params![trimmed, now, work_id],
            )?,
            None => conn.execute(
                "UPDATE works SET
                    title = COALESCE(NULLIF(original_title, ''), title),
                    title_locked = 0,
                    updated_at = ?1
                 WHERE id = ?2",
                params![now, work_id],
            )?,
        };
        if changed == 0 {
            return Err(anyhow!("Work {} not found", work_id));
        }
        Ok(())
    }

    pub fn update_work_cover(&self, work_id: i64, cover_path: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE works SET cover_path = ?1, updated_at = ?2 WHERE id = ?3",
            params![cover_path, now, work_id],
        )?;
        Ok(())
    }

    pub fn list_unscraped_dlsite_works(&self) -> Result<Vec<(i64, String)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, work_code FROM works
             WHERE work_code IS NOT NULL AND work_code != '' AND metadata_scraped = 0
             ORDER BY id ASC",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn list_unfetched_metadata_targets(&self) -> Result<Vec<MetadataFetchTarget>> {
        let conn = self.conn.lock().unwrap();
        let mut targets = Vec::new();
        let mut local_codes = HashSet::new();

        {
            let mut stmt = conn.prepare(
                "SELECT id, work_code, title FROM works
                 WHERE work_code IS NOT NULL AND TRIM(work_code) != ''
                 ORDER BY id ASC",
            )?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            for (_, code, _) in &rows {
                local_codes.insert(code.trim().to_uppercase());
            }
            drop(rows);
        }

        {
            let mut stmt = conn.prepare(
                "SELECT id, work_code, title FROM works
                 WHERE work_code IS NOT NULL AND TRIM(work_code) != '' AND metadata_scraped = 0
                 ORDER BY id ASC",
            )?;
            for row in stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .flatten()
            {
                let upper = row.1.trim().to_uppercase();
                targets.push(MetadataFetchTarget {
                    local_work_id: Some(row.0),
                    work_code: upper,
                    title: row.2,
                });
            }
        }

        let mut seen_cloud = HashSet::new();
        {
            let mut stmt = conn.prepare(
                "SELECT work_code, COALESCE(NULLIF(custom_title, ''), title)
                 FROM dlsite_purchases
                 WHERE metadata_fetched = 0
                 ORDER BY COALESCE(purchased_at, '') DESC, work_code ASC",
            )?;
            for row in stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .flatten()
            {
                let upper = row.0.trim().to_uppercase();
                if upper.is_empty() || local_codes.contains(&upper) || !seen_cloud.insert(upper.clone()) {
                    continue;
                }
                targets.push(MetadataFetchTarget {
                    local_work_id: None,
                    work_code: upper,
                    title: row.1,
                });
            }
        }

        Ok(targets)
    }

    pub fn get_metadata_fetch_counts(&self) -> Result<(usize, usize)> {
        let conn = self.conn.lock().unwrap();
        let (local_total, local_unfetched): (i64, i64) = conn.query_row(
            "SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN metadata_scraped = 0 THEN 1 ELSE 0 END), 0)
             FROM works
             WHERE work_code IS NOT NULL AND TRIM(work_code) != ''",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        let (cloud_total, cloud_unfetched): (i64, i64) = conn.query_row(
            "SELECT
                COUNT(DISTINCT UPPER(TRIM(p.work_code))),
                COUNT(DISTINCT CASE WHEN p.metadata_fetched = 0 THEN UPPER(TRIM(p.work_code)) END)
             FROM dlsite_purchases p
             WHERE TRIM(p.work_code) != ''
               AND NOT EXISTS (
                   SELECT 1 FROM works w
                   WHERE UPPER(TRIM(COALESCE(w.work_code, ''))) = UPPER(TRIM(p.work_code))
               )",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;

        Ok((
            (local_unfetched + cloud_unfetched).max(0) as usize,
            (local_total + cloud_total).max(0) as usize,
        ))
    }
}
