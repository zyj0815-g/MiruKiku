use super::{Database, DlsitePurchaseInsert, ScrapedMetadataUpdate};
use crate::models::{
    DlsitePurchaseListResponse, DlsitePurchaseQuery, DlsitePurchasedWork, StoredDlsiteSession,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};

impl Database {
    // --- DLsite Session ---

    pub fn get_dlsite_session(&self) -> Result<Option<StoredDlsiteSession>> {
        let conn = self.conn.lock().unwrap();
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'dlsite_session'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match val {
            Some(json) => Ok(serde_json::from_str(&json).ok()),
            None => Ok(None),
        }
    }

    pub fn save_dlsite_session(&self, session: &StoredDlsiteSession) -> Result<()> {
        let json = serde_json::to_string(session)?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('dlsite_session', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(())
    }

    pub fn clear_dlsite_session(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM settings WHERE key = 'dlsite_session'",
            [],
        )?;
        Ok(())
    }

    // --- DLsite Purchased Works ---

    pub fn replace_dlsite_purchases(&self, items: &[DlsitePurchaseInsert]) -> Result<usize> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO dlsite_purchases (
                    work_code, title, work_type, dlsite_work_type, circle_name, circle_id,
                    age_rating, cover_url, thumb_url, purchased_at, release_date, updated_at,
                    content_size_bytes, downloadable, cvs_json, tags_json, synced_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16, ?17
                ) ON CONFLICT(work_code) DO UPDATE SET
                    title = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0 THEN dlsite_purchases.title
                        ELSE excluded.title
                    END,
                    work_type = excluded.work_type,
                    dlsite_work_type = COALESCE(excluded.dlsite_work_type, dlsite_purchases.dlsite_work_type),
                    circle_name = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0
                            THEN COALESCE(NULLIF(dlsite_purchases.circle_name, ''), excluded.circle_name)
                        ELSE excluded.circle_name
                    END,
                    circle_id = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0
                            THEN COALESCE(dlsite_purchases.circle_id, excluded.circle_id)
                        ELSE excluded.circle_id
                    END,
                    age_rating = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0 AND dlsite_purchases.age_rating != 'unknown'
                            THEN dlsite_purchases.age_rating
                        ELSE excluded.age_rating
                    END,
                    cover_url = COALESCE(excluded.cover_url, dlsite_purchases.cover_url),
                    thumb_url = COALESCE(excluded.thumb_url, dlsite_purchases.thumb_url),
                    purchased_at = COALESCE(excluded.purchased_at, dlsite_purchases.purchased_at),
                    release_date = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0
                            THEN COALESCE(dlsite_purchases.release_date, excluded.release_date)
                        ELSE excluded.release_date
                    END,
                    updated_at = excluded.updated_at,
                    content_size_bytes = excluded.content_size_bytes,
                    downloadable = excluded.downloadable,
                    cvs_json = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0 THEN dlsite_purchases.cvs_json
                        ELSE excluded.cvs_json
                    END,
                    tags_json = CASE
                        WHEN dlsite_purchases.metadata_fetched != 0 THEN dlsite_purchases.tags_json
                        ELSE excluded.tags_json
                    END,
                    synced_at = excluded.synced_at",
            )?;
            for item in items {
                let cvs_json = serde_json::to_string(&item.cvs)?;
                let tags_json = serde_json::to_string(&item.tags)?;
                stmt.execute(params![
                    item.work_code.trim().to_uppercase(),
                    item.title,
                    item.work_type,
                    item.dlsite_work_type,
                    item.circle_name,
                    item.circle_id,
                    item.age_rating,
                    item.cover_url,
                    item.thumb_url,
                    item.purchased_at,
                    item.release_date,
                    item.updated_at,
                    item.content_size_bytes,
                    item.downloadable as i64,
                    cvs_json,
                    tags_json,
                    now
                ])?;
            }
        }
        tx.commit()?;
        Ok(items.len())
    }

    pub fn update_dlsite_purchase_title(
        &self,
        work_code: &str,
        custom_title: Option<&str>,
    ) -> Result<DlsitePurchasedWork> {
        let upper = work_code.trim().to_uppercase();
        {
            let conn = self.conn.lock().unwrap();
            let changed = match custom_title.map(str::trim).filter(|s| !s.is_empty()) {
                Some(trimmed) => conn.execute(
                    "UPDATE dlsite_purchases SET
                        original_title = COALESCE(NULLIF(original_title, ''), title),
                        custom_title = ?1
                     WHERE UPPER(work_code) = ?2",
                    params![trimmed, upper],
                )?,
                None => conn.execute(
                    "UPDATE dlsite_purchases SET custom_title = NULL WHERE UPPER(work_code) = ?1",
                    params![upper],
                )?,
            };
            if changed == 0 {
                return Err(anyhow!("DLsite purchase {} not found", upper));
            }
        }
        self.get_dlsite_purchase(&upper)?
            .ok_or_else(|| anyhow!("DLsite purchase {} not found", upper))
    }

    pub fn apply_scraped_purchase_metadata(
        &self,
        work_code: &str,
        meta: &ScrapedMetadataUpdate,
    ) -> Result<bool> {
        let upper = work_code.trim().to_uppercase();
        let cvs_json = serde_json::to_string(&meta.cvs)?;
        let tags_json = serde_json::to_string(&meta.tags)?;
        let illustrators_json = serde_json::to_string(&meta.illustrators)?;
        let scenarios_json = serde_json::to_string(&meta.scenarios)?;
        let sample_images_json = serde_json::to_string(&meta.sample_images)?;
        let conn = self.conn.lock().unwrap();
        let changed = conn.execute(
            "UPDATE dlsite_purchases SET
                original_title = COALESCE(NULLIF(original_title, ''), NULLIF(title, ''), NULLIF(?2, '')),
                title = ?1,
                dlsite_work_type = COALESCE(?3, dlsite_work_type),
                work_type = COALESCE(?4, work_type),
                circle_name = COALESCE(?5, circle_name),
                circle_id = COALESCE(?6, circle_id),
                series_name = ?7,
                age_rating = CASE WHEN ?8 != 'unknown' THEN ?8 ELSE age_rating END,
                release_date = COALESCE(?9, release_date),
                description = ?10,
                dlsite_rating = ?11,
                dlsite_review_count = ?12,
                cvs_json = ?13,
                tags_json = ?14,
                illustrators_json = ?15,
                scenarios_json = ?16,
                sample_images_json = ?17,
                metadata_fetched = 1
             WHERE UPPER(work_code) = ?18",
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
                meta.dlsite_rating,
                meta.dlsite_review_count,
                cvs_json,
                tags_json,
                illustrators_json,
                scenarios_json,
                sample_images_json,
                upper
            ],
        )?;
        Ok(changed > 0)
    }

    pub fn count_dlsite_purchases_and_last_sync(&self) -> Result<(i64, Option<String>)> {
        let conn = self.conn.lock().unwrap();
        let row = conn.query_row(
            "SELECT COUNT(*), MAX(synced_at) FROM dlsite_purchases",
            [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?)),
        )?;
        Ok(row)
    }

    pub fn find_local_work_id_by_code(&self, work_code: &str) -> Result<Option<i64>> {
        let upper = work_code.trim().to_uppercase();
        let conn = self.conn.lock().unwrap();
        let id = conn
            .query_row(
                "SELECT id FROM works WHERE UPPER(COALESCE(work_code, '')) = ?1 ORDER BY id ASC LIMIT 1",
                params![upper],
                |r| r.get(0),
            )
            .optional()?;
        Ok(id)
    }

    pub fn get_dlsite_purchase(&self, work_code: &str) -> Result<Option<DlsitePurchasedWork>> {
        let upper = work_code.trim().to_uppercase();
        let conn = self.conn.lock().unwrap();
        let item = conn
            .query_row(
                "SELECT
                    p.work_code, COALESCE(NULLIF(p.custom_title, ''), p.title), p.work_type, p.dlsite_work_type,
                    p.circle_name, p.circle_id, p.age_rating, p.cover_url, p.thumb_url,
                    p.purchased_at, p.release_date, p.updated_at, p.content_size_bytes,
                    p.downloadable, p.cvs_json, p.tags_json,
                    (SELECT w.id FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1) AS local_work_id,
                    (SELECT w.source_path FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1) AS local_source_path,
                    (SELECT COUNT(*) FROM mounted_subtitles m WHERE UPPER(m.work_key) = UPPER(p.work_code)) AS mounted_cnt,
                    COALESCE((SELECT w.total_duration_sec FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1), 0) AS local_duration_sec,
                    COALESCE((SELECT w.is_archive FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1), 0) AS local_is_archive,
                    p.original_title,
                    (p.custom_title IS NOT NULL AND TRIM(p.custom_title) != '') AS title_locked,
                    p.metadata_fetched,
                    p.description,
                    p.dlsite_rating,
                    p.dlsite_review_count,
                    p.illustrators_json,
                    p.scenarios_json
                 FROM dlsite_purchases p
                 WHERE UPPER(p.work_code) = ?1",
                params![upper],
                |row| {
                    let cvs_json: String = row.get(14)?;
                    let tags_json: String = row.get(15)?;
                    let illustrators_json: String = row.get(27)?;
                    let scenarios_json: String = row.get(28)?;
                    Ok(DlsitePurchasedWork {
                        work_code: row.get(0)?,
                        title: row.get(1)?,
                        original_title: row.get(21)?,
                        title_locked: row.get::<_, i64>(22)? != 0,
                        metadata_fetched: row.get::<_, i64>(23)? != 0,
                        description: row.get(24)?,
                        dlsite_rating: row.get(25)?,
                        dlsite_review_count: row.get(26)?,
                        illustrators: serde_json::from_str(&illustrators_json).unwrap_or_default(),
                        scenarios: serde_json::from_str(&scenarios_json).unwrap_or_default(),
                        work_type: row.get(2)?,
                        dlsite_work_type: row.get(3)?,
                        circle_name: row.get(4)?,
                        circle_id: row.get(5)?,
                        age_rating: row.get(6)?,
                        cover_url: row.get(7)?,
                        thumb_url: row.get(8)?,
                        purchased_at: row.get(9)?,
                        release_date: row.get(10)?,
                        updated_at: row.get(11)?,
                        content_size_bytes: row.get(12)?,
                        downloadable: row.get::<_, i64>(13)? != 0,
                        cvs: serde_json::from_str(&cvs_json).unwrap_or_default(),
                        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                        local_work_id: row.get(16)?,
                        local_source_path: row.get(17)?,
                        mounted_subtitle_count: row.get(18)?,
                        local_duration_sec: row.get(19)?,
                        local_is_archive: row.get::<_, i64>(20)? != 0,
                    })
                },
            )
            .optional()?;
        Ok(item)
    }

    pub fn list_dlsite_purchases(
        &self,
        query: &DlsitePurchaseQuery,
    ) -> Result<DlsitePurchaseListResponse> {
        let conn = self.conn.lock().unwrap();

        let (all_total, local_count, last_synced_at): (i64, i64, Option<String>) = conn.query_row(
            "SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN EXISTS (
                    SELECT 1 FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code)
                ) THEN 1 ELSE 0 END), 0),
                MAX(p.synced_at)
             FROM dlsite_purchases p",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let cloud_only_count = (all_total - local_count).max(0);

        let mut conditions: Vec<String> = Vec::new();
        let mut args: Vec<Box<dyn ToSql>> = Vec::new();

        if let Some(search) = &query.search {
            let trimmed = search.trim();
            if !trimmed.is_empty() {
                let pattern = format!("%{}%", trimmed);
                conditions.push(
                    "(p.work_code LIKE ? OR COALESCE(NULLIF(p.custom_title, ''), p.title) LIKE ? OR p.title LIKE ? OR COALESCE(p.original_title, '') LIKE ? OR COALESCE(p.circle_name, '') LIKE ? OR p.cvs_json LIKE ? OR p.tags_json LIKE ?)"
                        .to_string(),
                );
                for _ in 0..7 {
                    args.push(Box::new(pattern.clone()));
                }
            }
        }
        if let Some(wt) = &query.work_type {
            if !wt.is_empty() && wt != "all" {
                conditions.push("p.work_type = ?".to_string());
                args.push(Box::new(wt.clone()));
            }
        }
        if let Some(age) = &query.age_rating {
            if !age.is_empty() && age != "all_ages_filter" && age != "all_filter" {
                conditions.push("p.age_rating = ?".to_string());
                args.push(Box::new(age.clone()));
            }
        }
        match query.local_status.as_deref() {
            Some("local") => {
                conditions.push(
                    "EXISTS (SELECT 1 FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code))"
                        .to_string(),
                );
            }
            Some("cloud_only") => {
                conditions.push(
                    "NOT EXISTS (SELECT 1 FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code))"
                        .to_string(),
                );
            }
            _ => {}
        }

        let where_clause = if conditions.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", conditions.join(" AND "))
        };

        let count_sql = format!("SELECT COUNT(*) FROM dlsite_purchases p {}", where_clause);
        let total: i64 = conn.query_row(
            &count_sql,
            params_from_iter(args.iter().map(|b| b.as_ref())),
            |r| r.get(0),
        )?;

        let sort_dir = match query.sort_dir.as_deref() {
            Some("asc") => "ASC",
            _ => "DESC",
        };
        let order_clause = match query.sort_by.as_deref() {
            Some("release_date") => {
                format!("ORDER BY COALESCE(p.release_date, '') {}, p.work_code DESC", sort_dir)
            }
            Some("title") => format!(
                "ORDER BY COALESCE(NULLIF(p.custom_title, ''), p.title) COLLATE NOCASE {}",
                sort_dir
            ),
            Some("work_code") => format!("ORDER BY p.work_code {}", sort_dir),
            Some("content_size_bytes") => {
                format!("ORDER BY p.content_size_bytes {}, p.work_code DESC", sort_dir)
            }
            _ => format!(
                "ORDER BY COALESCE(p.purchased_at, '') {}, p.work_code DESC",
                sort_dir
            ),
        };

        let limit = query.limit.unwrap_or(500).clamp(1, 2000);
        let offset = query.offset.unwrap_or(0).max(0);
        let sql = format!(
            "SELECT
                p.work_code, COALESCE(NULLIF(p.custom_title, ''), p.title), p.work_type, p.dlsite_work_type,
                p.circle_name, p.circle_id, p.age_rating, p.cover_url, p.thumb_url,
                p.purchased_at, p.release_date, p.updated_at, p.content_size_bytes,
                p.downloadable, p.cvs_json, p.tags_json,
                (SELECT w.id FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1) AS local_work_id,
                (SELECT w.source_path FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1) AS local_source_path,
                (SELECT COUNT(*) FROM mounted_subtitles m WHERE UPPER(m.work_key) = UPPER(p.work_code)) AS mounted_cnt,
                COALESCE((SELECT w.total_duration_sec FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1), 0) AS local_duration_sec,
                COALESCE((SELECT w.is_archive FROM works w WHERE UPPER(COALESCE(w.work_code, '')) = UPPER(p.work_code) ORDER BY w.id ASC LIMIT 1), 0) AS local_is_archive,
                p.original_title,
                (p.custom_title IS NOT NULL AND TRIM(p.custom_title) != '') AS title_locked,
                p.metadata_fetched,
                p.description,
                p.dlsite_rating,
                p.dlsite_review_count,
                p.illustrators_json,
                p.scenarios_json
             FROM dlsite_purchases p {} {} LIMIT ? OFFSET ?",
            where_clause, order_clause
        );

        let mut query_args = args;
        query_args.push(Box::new(limit));
        query_args.push(Box::new(offset));

        let mut stmt = conn.prepare(&sql)?;
        let items = stmt
            .query_map(
                params_from_iter(query_args.iter().map(|b| b.as_ref())),
                |row| {
                    let cvs_json: String = row.get(14)?;
                    let tags_json: String = row.get(15)?;
                    let illustrators_json: String = row.get(27)?;
                    let scenarios_json: String = row.get(28)?;
                    Ok(DlsitePurchasedWork {
                        work_code: row.get(0)?,
                        title: row.get(1)?,
                        original_title: row.get(21)?,
                        title_locked: row.get::<_, i64>(22)? != 0,
                        metadata_fetched: row.get::<_, i64>(23)? != 0,
                        description: row.get(24)?,
                        dlsite_rating: row.get(25)?,
                        dlsite_review_count: row.get(26)?,
                        illustrators: serde_json::from_str(&illustrators_json).unwrap_or_default(),
                        scenarios: serde_json::from_str(&scenarios_json).unwrap_or_default(),
                        work_type: row.get(2)?,
                        dlsite_work_type: row.get(3)?,
                        circle_name: row.get(4)?,
                        circle_id: row.get(5)?,
                        age_rating: row.get(6)?,
                        cover_url: row.get(7)?,
                        thumb_url: row.get(8)?,
                        purchased_at: row.get(9)?,
                        release_date: row.get(10)?,
                        updated_at: row.get(11)?,
                        content_size_bytes: row.get(12)?,
                        downloadable: row.get::<_, i64>(13)? != 0,
                        cvs: serde_json::from_str(&cvs_json).unwrap_or_default(),
                        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                        local_work_id: row.get(16)?,
                        local_source_path: row.get(17)?,
                        mounted_subtitle_count: row.get(18)?,
                        local_duration_sec: row.get(19)?,
                        local_is_archive: row.get::<_, i64>(20)? != 0,
                    })
                },
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(DlsitePurchaseListResponse {
            items,
            total,
            local_count,
            cloud_only_count,
            last_synced_at,
        })
    }
}
