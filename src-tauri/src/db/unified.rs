use super::Database;
use crate::models::WorkSummary;
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};

impl Database {
    pub(super) fn load_unified_works(
        conn: &Connection,
        media_base_url: &str,
        media_token: &str,
    ) -> Result<Vec<WorkSummary>> {
        // 1. Load DLsite purchased works map (for enriching local works & appending cloud-only items)
        struct PurchaseRow {
            rowid: i64,
            work_code: String,
            title: String,
            original_title: Option<String>,
            title_locked: bool,
            metadata_fetched: bool,
            work_type: String,
            dlsite_work_type: Option<String>,
            circle_name: Option<String>,
            circle_id: Option<String>,
            series_name: Option<String>,
            age_rating: String,
            cover_url: Option<String>,
            thumb_url: Option<String>,
            purchased_at: Option<String>,
            release_date: Option<String>,
            updated_at: Option<String>,
            content_size_bytes: i64,
            dlsite_rating: Option<f64>,
            dlsite_review_count: i64,
            cvs: Vec<String>,
            tags: Vec<String>,
            synced_at: String,
            mounted_cnt: i64,
        }

        let mut p_stmt = conn.prepare(
            "SELECT
                p.rowid, p.work_code, COALESCE(NULLIF(p.custom_title, ''), p.title), p.work_type, p.dlsite_work_type,
                p.circle_name, p.circle_id, p.age_rating, p.cover_url, p.thumb_url,
                p.purchased_at, p.release_date, p.updated_at, p.content_size_bytes,
                p.cvs_json, p.tags_json, p.synced_at,
                (SELECT COUNT(*) FROM mounted_subtitles m WHERE UPPER(m.work_key) = UPPER(p.work_code)) AS mounted_cnt,
                p.original_title,
                (p.custom_title IS NOT NULL AND TRIM(p.custom_title) != '') AS title_locked,
                p.metadata_fetched,
                p.series_name,
                p.dlsite_rating,
                p.dlsite_review_count
             FROM dlsite_purchases p",
        )?;
        let purchase_rows: Vec<PurchaseRow> = p_stmt
            .query_map([], |row| {
                let cvs_json: String = row.get(14)?;
                let tags_json: String = row.get(15)?;
                Ok(PurchaseRow {
                    rowid: row.get(0)?,
                    work_code: row.get(1)?,
                    title: row.get(2)?,
                    original_title: row.get(18)?,
                    title_locked: row.get::<_, i64>(19)? != 0,
                    metadata_fetched: row.get::<_, i64>(20)? != 0,
                    work_type: row.get(3)?,
                    dlsite_work_type: row.get(4)?,
                    circle_name: row.get(5)?,
                    circle_id: row.get(6)?,
                    series_name: row.get(21)?,
                    age_rating: row.get(7)?,
                    cover_url: row.get(8)?,
                    thumb_url: row.get(9)?,
                    purchased_at: row.get(10)?,
                    release_date: row.get(11)?,
                    updated_at: row.get(12)?,
                    content_size_bytes: row.get(13)?,
                    dlsite_rating: row.get(22)?,
                    dlsite_review_count: row.get(23)?,
                    cvs: serde_json::from_str(&cvs_json).unwrap_or_default(),
                    tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                    synced_at: row.get(16)?,
                    mounted_cnt: row.get(17)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(p_stmt);

        let mut purchase_by_code: HashMap<String, &PurchaseRow> = HashMap::new();
        for p in &purchase_rows {
            purchase_by_code.insert(p.work_code.trim().to_uppercase(), p);
        }

        // 2. Load all local works
        let mut w_stmt = conn.prepare(
            "SELECT
                w.id, w.root_id, w.work_code, w.source_type, w.title, w.original_title,
                w.work_type, w.dlsite_work_type, w.circle_name, w.circle_id, w.series_name,
                w.age_rating, w.release_date, w.cover_path, w.source_path, w.is_archive,
                w.archive_format, w.has_subtitles, w.audio_count, w.image_count, w.pdf_count,
                w.game_exe_count, w.total_duration_sec, w.total_size_bytes, w.dlsite_rating,
                w.dlsite_review_count, w.user_rating, w.progress_status, w.play_count,
                w.last_played_at, w.last_track_vpath, w.last_position_sec, w.metadata_scraped,
                w.created_at, w.updated_at, w.title_locked
             FROM works w",
        )?;
        let raw_locals: Vec<(WorkSummary, Option<String>)> = w_stmt
            .query_map([], |row| {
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
                        title_locked: row.get::<_, i64>(35)? != 0,
                        created_at: row.get(33)?,
                        updated_at,
                        cvs: Vec::new(),
                        tags: Vec::new(),
                        collections: Vec::new(),
                        is_cloud_only: false,
                    },
                    last_track_vpath,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(w_stmt);

        let mut unified: Vec<WorkSummary> = Vec::with_capacity(raw_locals.len() + purchase_rows.len());
        let mut local_codes: HashSet<String> = HashSet::new();

        for (mut w, last_track_vpath) in raw_locals {
            w.cvs = Self::load_work_cvs(conn, w.id)?;
            w.tags = Self::load_work_tags(conn, w.id)?;
            w.collections = Self::load_work_collections(conn, w.id)?;

            if let Some(code) = w.work_code.as_deref() {
                let upper = code.trim().to_uppercase();
                if !upper.is_empty() {
                    local_codes.insert(upper.clone());
                    if let Some(p) = purchase_by_code.get(&upper) {
                        if w.age_rating == "unknown" && p.age_rating != "unknown" {
                            w.age_rating = p.age_rating.clone();
                        }
                        if w.circle_name
                            .as_deref()
                            .map(|s| s.trim().is_empty())
                            .unwrap_or(true)
                        {
                            if let Some(c) = p.circle_name.as_ref().filter(|s| !s.trim().is_empty())
                            {
                                w.circle_name = Some(c.clone());
                            }
                        }
                        if w.cvs.is_empty() && !p.cvs.is_empty() {
                            w.cvs = p.cvs.clone();
                        }
                        if w.tags.is_empty() && !p.tags.is_empty() {
                            w.tags = p.tags.clone();
                        }
                        if w.cover_url.is_none() {
                            w.cover_url = p.cover_url.clone().or_else(|| p.thumb_url.clone());
                        }
                        if w.dlsite_rating.is_none() && p.dlsite_rating.is_some() {
                            w.dlsite_rating = p.dlsite_rating;
                            if w.dlsite_review_count == 0 {
                                w.dlsite_review_count = p.dlsite_review_count;
                            }
                        }
                        if w.series_name.is_none() && p.series_name.is_some() {
                            w.series_name = p.series_name.clone();
                        }
                    }
                }
            }

            if let Some(vp) = last_track_vpath {
                w.last_track_id = conn
                    .query_row(
                        "SELECT id FROM work_files WHERE work_id = ?1 AND virtual_path = ?2",
                        params![w.id, vp],
                        |r| r.get(0),
                    )
                    .optional()?;
            }
            unified.push(w);
        }

        // 3. Append cloud-only DLsite purchases not present locally
        for p in &purchase_rows {
            let upper = p.work_code.trim().to_uppercase();
            if local_codes.contains(&upper) {
                continue;
            }
            let created_at = p
                .purchased_at
                .clone()
                .unwrap_or_else(|| p.synced_at.clone());
            let updated_at = p.updated_at.clone().unwrap_or_else(|| p.synced_at.clone());
            unified.push(WorkSummary {
                id: -p.rowid,
                root_id: 0,
                work_code: Some(upper.clone()),
                source_type: "dlsite".to_string(),
                title: p.title.clone(),
                original_title: p.original_title.clone(),
                work_type: p.work_type.clone(),
                dlsite_work_type: p.dlsite_work_type.clone(),
                circle_name: p.circle_name.clone(),
                circle_id: p.circle_id.clone(),
                series_name: p.series_name.clone(),
                age_rating: p.age_rating.clone(),
                release_date: p.release_date.clone(),
                cover_url: p.cover_url.clone().or_else(|| p.thumb_url.clone()),
                source_path: format!("dlsite-play://{}", upper),
                is_archive: false,
                archive_format: None,
                has_subtitles: p.mounted_cnt > 0,
                audio_count: 0,
                image_count: 0,
                pdf_count: 0,
                game_exe_count: 0,
                total_duration_sec: 0.0,
                total_size_bytes: p.content_size_bytes,
                dlsite_rating: p.dlsite_rating,
                dlsite_review_count: p.dlsite_review_count,
                user_rating: 0,
                progress_status: "unplayed".to_string(),
                play_count: 0,
                last_played_at: None,
                last_track_id: None,
                last_position_sec: 0.0,
                metadata_scraped: p.metadata_fetched,
                title_locked: p.title_locked,
                created_at,
                updated_at,
                cvs: p.cvs.clone(),
                tags: p.tags.clone(),
                collections: Vec::new(),
                is_cloud_only: true,
            });
        }

        Ok(unified)
    }

    pub(super) fn load_work_cvs(conn: &Connection, work_id: i64) -> Result<Vec<String>> {
        let mut stmt =
            conn.prepare("SELECT name FROM work_cvs WHERE work_id = ?1 ORDER BY name ASC")?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub(super) fn load_work_tags(conn: &Connection, work_id: i64) -> Result<Vec<String>> {
        let mut stmt =
            conn.prepare("SELECT name FROM work_tags WHERE work_id = ?1 ORDER BY name ASC")?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub(super) fn load_work_collections(conn: &Connection, work_id: i64) -> Result<Vec<i64>> {
        let mut stmt = conn.prepare(
            "SELECT collection_id FROM collection_works WHERE work_id = ?1 ORDER BY collection_id ASC",
        )?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub(super) fn load_work_creators(conn: &Connection, work_id: i64, role: &str) -> Result<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT name FROM work_creators WHERE work_id = ?1 AND role = ?2 ORDER BY name ASC",
        )?;
        let rows = stmt
            .query_map(params![work_id, role], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}
