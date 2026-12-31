use crate::models::{
    AppSettings, Collection, DlsitePurchaseListResponse, DlsitePurchaseQuery, DlsitePurchasedWork,
    FacetItem, LibraryRoot, LibraryStats, MediaEntry, MountedSubtitle, StoredDlsiteSession,
    WorkDetail, WorkListResponse, WorkMetadataPatch, WorkQuery, WorkSummary,
};
use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use rand::{seq::SliceRandom, SeedableRng};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, ToSql};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, Clone)]
pub struct ScannedFileInsert {
    pub virtual_path: String,
    pub name: String,
    pub parent_path: String,
    pub is_dir: bool,
    pub is_archive_container: bool,
    pub disk_path: Option<String>,
    pub archive_path: Option<String>,
    pub inner_path: Option<String>,
    pub kind: String,
    pub size_bytes: i64,
    pub duration_sec: Option<f64>,
    pub audio_format: Option<String>,
    pub sample_rate: Option<i64>,
    pub bitrate_kbps: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ScannedWorkInsert {
    pub root_id: i64,
    pub work_code: Option<String>,
    pub source_type: String,
    pub title: String,
    pub work_type: String,
    pub source_path: String,
    pub is_archive: bool,
    pub archive_format: Option<String>,
    pub cover_path: Option<String>,
    pub has_subtitles: bool,
    pub audio_count: i64,
    pub image_count: i64,
    pub pdf_count: i64,
    pub game_exe_count: i64,
    pub total_duration_sec: f64,
    pub total_size_bytes: i64,
    pub default_launch_target: Option<String>,
    pub inferred_circle: Option<String>,
    pub files: Vec<ScannedFileInsert>,
    pub subtitle_matches: HashMap<String, String>, // audio virtual_path -> subtitle virtual_path
}

#[derive(Debug, Clone)]
pub struct FileStreamRecord {
    pub id: i64,
    pub work_id: i64,
    pub virtual_path: String,
    pub name: String,
    pub kind: String,
    pub disk_path: Option<String>,
    pub archive_path: Option<String>,
    pub inner_path: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ScrapedMetadataUpdate {
    pub title: String,
    pub original_title: Option<String>,
    pub dlsite_work_type: Option<String>,
    pub work_type_override: Option<String>,
    pub circle_name: Option<String>,
    pub circle_id: Option<String>,
    pub series_name: Option<String>,
    pub age_rating: String,
    pub release_date: Option<String>,
    pub description: Option<String>,
    pub cover_path: Option<String>,
    pub sample_images: Vec<String>,
    pub dlsite_rating: Option<f64>,
    pub dlsite_review_count: i64,
    pub cvs: Vec<String>,
    pub tags: Vec<String>,
    pub illustrators: Vec<String>,
    pub scenarios: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct DlsitePurchaseInsert {
    pub work_code: String,
    pub title: String,
    pub work_type: String,
    pub dlsite_work_type: Option<String>,
    pub circle_name: Option<String>,
    pub circle_id: Option<String>,
    pub age_rating: String,
    pub cover_url: Option<String>,
    pub thumb_url: Option<String>,
    pub purchased_at: Option<String>,
    pub release_date: Option<String>,
    pub updated_at: Option<String>,
    pub content_size_bytes: i64,
    pub downloadable: bool,
    pub cvs: Vec<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MetadataFetchTarget {
    pub local_work_id: Option<i64>,
    pub work_code: String,
    pub title: String,
}

fn ensure_column(conn: &Connection, table: &str, column: &str, definition: &str) -> Result<()> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({})", table))?;
    let exists = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .flatten()
        .any(|name| name.eq_ignore_ascii_case(column));
    if !exists {
        conn.execute(
            &format!("ALTER TABLE {} ADD COLUMN {} {}", table, column, definition),
            [],
        )?;
    }
    Ok(())
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)
            .with_context(|| format!("Failed to open SQLite database at {}", db_path.display()))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;",
        )?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        db.recalculate_all_audio_durations()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS library_roots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                last_scanned_at TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS works (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
                work_code TEXT,
                source_type TEXT NOT NULL DEFAULT 'local',
                title TEXT NOT NULL,
                original_title TEXT,
                work_type TEXT NOT NULL DEFAULT 'audio',
                dlsite_work_type TEXT,
                circle_name TEXT,
                circle_id TEXT,
                series_name TEXT,
                age_rating TEXT NOT NULL DEFAULT 'unknown',
                release_date TEXT,
                description TEXT,
                cover_path TEXT,
                sample_images_json TEXT NOT NULL DEFAULT '[]',
                source_path TEXT NOT NULL UNIQUE,
                is_archive INTEGER NOT NULL DEFAULT 0,
                archive_format TEXT,
                has_subtitles INTEGER NOT NULL DEFAULT 0,
                audio_count INTEGER NOT NULL DEFAULT 0,
                image_count INTEGER NOT NULL DEFAULT 0,
                pdf_count INTEGER NOT NULL DEFAULT 0,
                game_exe_count INTEGER NOT NULL DEFAULT 0,
                total_duration_sec REAL NOT NULL DEFAULT 0,
                total_size_bytes INTEGER NOT NULL DEFAULT 0,
                dlsite_rating REAL,
                dlsite_review_count INTEGER NOT NULL DEFAULT 0,
                user_rating INTEGER NOT NULL DEFAULT 0,
                progress_status TEXT NOT NULL DEFAULT 'unplayed',
                play_count INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT,
                last_track_vpath TEXT,
                last_position_sec REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                launch_target TEXT,
                metadata_scraped INTEGER NOT NULL DEFAULT 0,
                metadata_manual INTEGER NOT NULL DEFAULT 0,
                title_locked INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_works_code ON works(work_code);
            CREATE INDEX IF NOT EXISTS idx_works_type ON works(work_type);
            CREATE INDEX IF NOT EXISTS idx_works_circle ON works(circle_name);
            CREATE INDEX IF NOT EXISTS idx_works_status ON works(progress_status);

            CREATE TABLE IF NOT EXISTS work_cvs (
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                PRIMARY KEY (work_id, name)
            );
            CREATE INDEX IF NOT EXISTS idx_work_cvs_name ON work_cvs(name);

            CREATE TABLE IF NOT EXISTS work_tags (
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                PRIMARY KEY (work_id, name)
            );
            CREATE INDEX IF NOT EXISTS idx_work_tags_name ON work_tags(name);

            CREATE TABLE IF NOT EXISTS work_creators (
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                name TEXT NOT NULL,
                PRIMARY KEY (work_id, role, name)
            );

            CREATE TABLE IF NOT EXISTS work_files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                virtual_path TEXT NOT NULL,
                name TEXT NOT NULL,
                parent_path TEXT NOT NULL,
                is_dir INTEGER NOT NULL DEFAULT 0,
                is_archive_container INTEGER NOT NULL DEFAULT 0,
                disk_path TEXT,
                archive_path TEXT,
                inner_path TEXT,
                kind TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                duration_sec REAL,
                audio_format TEXT,
                sample_rate INTEGER,
                bitrate_kbps INTEGER,
                matched_subtitle_id INTEGER,
                UNIQUE (work_id, virtual_path)
            );
            CREATE INDEX IF NOT EXISTS idx_work_files_work ON work_files(work_id);

            CREATE TABLE IF NOT EXISTS collections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '#DF5E3E',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collection_works (
                collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                added_at TEXT NOT NULL,
                PRIMARY KEY (collection_id, work_id)
            );

            CREATE TABLE IF NOT EXISTS media_progress (
                work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                virtual_path TEXT NOT NULL,
                position REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (work_id, virtual_path)
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS dlsite_purchases (
                work_code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                work_type TEXT NOT NULL DEFAULT 'mixed',
                dlsite_work_type TEXT,
                circle_name TEXT,
                circle_id TEXT,
                age_rating TEXT NOT NULL DEFAULT 'unknown',
                cover_url TEXT,
                thumb_url TEXT,
                purchased_at TEXT,
                release_date TEXT,
                updated_at TEXT,
                content_size_bytes INTEGER NOT NULL DEFAULT 0,
                downloadable INTEGER NOT NULL DEFAULT 1,
                cvs_json TEXT NOT NULL DEFAULT '[]',
                tags_json TEXT NOT NULL DEFAULT '[]',
                metadata_fetched INTEGER NOT NULL DEFAULT 0,
                custom_title TEXT,
                original_title TEXT,
                description TEXT,
                series_name TEXT,
                dlsite_rating REAL,
                dlsite_review_count INTEGER NOT NULL DEFAULT 0,
                illustrators_json TEXT NOT NULL DEFAULT '[]',
                scenarios_json TEXT NOT NULL DEFAULT '[]',
                sample_images_json TEXT NOT NULL DEFAULT '[]',
                synced_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_dlsite_purchases_date ON dlsite_purchases(purchased_at);

            CREATE TABLE IF NOT EXISTS mounted_subtitles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                work_key TEXT NOT NULL,
                track_vpath TEXT NOT NULL,
                subtitle_path TEXT NOT NULL,
                subtitle_name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE (work_key, track_vpath)
            );
            CREATE INDEX IF NOT EXISTS idx_mounted_subtitles_work ON mounted_subtitles(work_key);
            "#,
        )?;

        // A rating used to double as a favorite. Import it only on the first upgrade.
        conn.execute_batch(
            "BEGIN IMMEDIATE;
             CREATE TABLE IF NOT EXISTS favorites (work_key TEXT PRIMARY KEY);
             INSERT OR IGNORE INTO favorites (work_key)
             SELECT COALESCE(NULLIF(UPPER(TRIM(work_code)), ''), 'local:' || id)
             FROM works WHERE user_rating >= 5
               AND NOT EXISTS (SELECT 1 FROM settings WHERE key='favorites_imported');
             INSERT OR IGNORE INTO settings (key, value) VALUES ('favorites_imported', '1');
             COMMIT;",
        )?;

        // Idempotent migrations for existing databases
        ensure_column(&conn, "works", "title_locked", "INTEGER NOT NULL DEFAULT 0")?;

        ensure_column(
            &conn,
            "dlsite_purchases",
            "metadata_fetched",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(&conn, "dlsite_purchases", "custom_title", "TEXT")?;
        ensure_column(&conn, "dlsite_purchases", "original_title", "TEXT")?;
        ensure_column(&conn, "dlsite_purchases", "description", "TEXT")?;
        ensure_column(&conn, "dlsite_purchases", "series_name", "TEXT")?;
        ensure_column(&conn, "dlsite_purchases", "dlsite_rating", "REAL")?;
        ensure_column(
            &conn,
            "dlsite_purchases",
            "dlsite_review_count",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            &conn,
            "dlsite_purchases",
            "illustrators_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            &conn,
            "dlsite_purchases",
            "scenarios_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            &conn,
            "dlsite_purchases",
            "sample_images_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        Ok(())
    }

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

        // Keep IDs for unchanged paths: live queues and stream URLs use them.
        let existing_ids = {
            let mut stmt = tx.prepare("SELECT virtual_path, id FROM work_files WHERE work_id = ?1")?;
            let rows = stmt.query_map(params![work_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?;
            rows.collect::<rusqlite::Result<HashMap<_, _>>>()?
        };
        tx.execute("DELETE FROM work_files WHERE work_id = ?1", params![work_id])?;

        let mut vpath_to_id: HashMap<String, i64> = HashMap::with_capacity(item.files.len());
        {
            let mut insert_stmt = tx.prepare(
                "INSERT INTO work_files (
                    work_id, virtual_path, name, parent_path, is_dir, is_archive_container,
                    disk_path, archive_path, inner_path, kind, size_bytes,
                    duration_sec, audio_format, sample_rate, bitrate_kbps, id
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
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
                    f.bitrate_kbps,
                    existing_ids.get(&f.virtual_path)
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

    pub fn delete_work(&self, work_id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM works WHERE id = ?1", params![work_id])?;
        Ok(())
    }

    fn read_favorites(conn: &Connection) -> Result<HashSet<String>> {
        let mut stmt = conn.prepare("SELECT work_key FROM favorites")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn favorite_keys(&self) -> Result<HashSet<String>> {
        Self::read_favorites(&self.conn.lock().unwrap())
    }

    pub fn set_favorites(&self, keys: &[String], favorite: bool) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let sql = if favorite {
            "INSERT OR IGNORE INTO favorites (work_key) VALUES (?1)"
        } else {
            "DELETE FROM favorites WHERE work_key = ?1"
        };
        for key in keys {
            if key.trim().is_empty() {
                anyhow::bail!("Empty favorite key");
            }
            tx.execute(sql, params![key])?;
        }
        tx.commit()?;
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

        // Literal substring search, including SQL wildcard characters in file names.
        let mut local_extra_search_hits = HashSet::new();
        if let Some(st) = search_trimmed {
            let mut stmt = conn.prepare(
                "SELECT work_id FROM work_files WHERE instr(lower(name), lower(?1)) > 0
                 UNION SELECT id FROM works WHERE instr(lower(notes), lower(?1)) > 0",
            )?;
            for row in stmt.query_map(params![st], |r| r.get::<_, i64>(0))? {
                local_extra_search_hits.insert(row?);
            }
        }

        let favorites = if query.only_favorites == Some(true) {
            Some(Self::read_favorites(&conn)?)
        } else {
            None
        };
        let mut filtered: Vec<WorkSummary> = all_works
            .into_iter()
            .filter(|w| {
                if let Some(keys) = &favorites {
                    let key = w.work_code.as_deref().map(str::trim).filter(|v| !v.is_empty())
                        .map(str::to_uppercase).unwrap_or_else(|| format!("local:{}", w.id));
                    if !keys.contains(&key) {
                        return false;
                    }
                }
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
                        "downloaded" => {
                            if !w.is_downloaded {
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
                if let Some(seed) = query.random_seed {
                    filtered.sort_by_key(|w| w.id);
                    filtered.shuffle(&mut rand::rngs::StdRng::seed_from_u64(seed));
                } else {
                    filtered.shuffle(&mut rand::thread_rng());
                }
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
                    }).then_with(|| b.id.cmp(&a.id))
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
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
                });
            }
            Some("title") => {
                filtered.sort_by(|a, b| {
                    let ord = a.title.to_lowercase().cmp(&b.title.to_lowercase());
                    let ord = if desc { ord.reverse() } else { ord };
                    ord.then_with(|| b.id.cmp(&a.id))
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
                            last_track_name: None,
                            last_track_duration_sec: None,
                            last_position_sec: row.get(31)?,
                            metadata_scraped: row.get::<_, i64>(32)? != 0,
                            title_locked: row.get::<_, i64>(39)? != 0,
                            created_at: row.get(33)?,
                            updated_at,
                            cvs: Vec::new(),
                            tags: Vec::new(),
                            collections: Vec::new(),
                            is_cloud_only: false,
                            is_downloaded: false,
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
            if let Some(file) = files.iter().find(|f| f.virtual_path == vp) {
                summary.last_track_id = Some(file.id);
                summary.last_track_name = Some(file.name.clone());
                summary.last_track_duration_sec = file.duration_sec;
            }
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

    // --- Collections ---

    pub fn list_collections(&self) -> Result<Vec<Collection>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.description, c.color,
                    (SELECT COUNT(*) FROM collection_works cw WHERE cw.collection_id = c.id),
                    c.created_at
             FROM collections c ORDER BY c.created_at ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Collection {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    color: r.get(3)?,
                    work_count: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_collection(
        &self,
        name: &str,
        description: Option<String>,
        color: Option<String>,
    ) -> Result<Collection> {
        let now = Utc::now().to_rfc3339();
        let desc = description.unwrap_or_default();
        let col = color.unwrap_or_else(|| "#DF5E3E".to_string());
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO collections (name, description, color, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![name.trim(), desc, col, now],
        )?;
        let id = conn.last_insert_rowid();
        Ok(Collection {
            id,
            name: name.trim().to_string(),
            description: desc,
            color: col,
            work_count: 0,
            created_at: now,
        })
    }

    pub fn delete_collection(&self, collection_id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM collections WHERE id = ?1",
            params![collection_id],
        )?;
        Ok(())
    }

    pub fn toggle_work_in_collection(
        &self,
        collection_id: i64,
        work_id: i64,
        in_collection: bool,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        if in_collection {
            let now = Utc::now().to_rfc3339();
            conn.execute(
                "INSERT OR IGNORE INTO collection_works (collection_id, work_id, added_at) VALUES (?1, ?2, ?3)",
                params![collection_id, work_id, now],
            )?;
        } else {
            conn.execute(
                "DELETE FROM collection_works WHERE collection_id = ?1 AND work_id = ?2",
                params![collection_id, work_id],
            )?;
        }
        Ok(())
    }

    // --- Facets & Stats (computed over deduplicated unified local + cloud works) ---

    pub fn list_cvs(&self) -> Result<Vec<FacetItem>> {
        let conn = self.conn.lock().unwrap();
        let unified = Self::load_unified_works(&conn, "", "")?;
        let mut counts: HashMap<String, i64> = HashMap::new();
        for w in unified {
            for cv in w.cvs {
                if !cv.trim().is_empty() {
                    *counts.entry(cv).or_insert(0) += 1;
                }
            }
        }
        let mut items: Vec<FacetItem> = counts
            .into_iter()
            .map(|(name, count)| FacetItem { name, count })
            .collect();
        items.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        Ok(items)
    }

    pub fn list_circles(&self) -> Result<Vec<FacetItem>> {
        let conn = self.conn.lock().unwrap();
        let unified = Self::load_unified_works(&conn, "", "")?;
        let mut counts: HashMap<String, i64> = HashMap::new();
        for w in unified {
            if let Some(circle) = w.circle_name {
                let trimmed = circle.trim();
                if !trimmed.is_empty() {
                    *counts.entry(trimmed.to_string()).or_insert(0) += 1;
                }
            }
        }
        let mut items: Vec<FacetItem> = counts
            .into_iter()
            .map(|(name, count)| FacetItem { name, count })
            .collect();
        items.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        Ok(items)
    }

    pub fn list_tags(&self) -> Result<Vec<FacetItem>> {
        let conn = self.conn.lock().unwrap();
        let unified = Self::load_unified_works(&conn, "", "")?;
        let mut counts: HashMap<String, i64> = HashMap::new();
        for w in unified {
            for tag in w.tags {
                if !tag.trim().is_empty() {
                    *counts.entry(tag).or_insert(0) += 1;
                }
            }
        }
        let mut items: Vec<FacetItem> = counts
            .into_iter()
            .map(|(name, count)| FacetItem { name, count })
            .collect();
        items.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        Ok(items)
    }

    pub fn get_library_stats(&self) -> Result<LibraryStats> {
        let conn = self.conn.lock().unwrap();
        let unified = Self::load_unified_works(&conn, "", "")?;
        let mut audio_works = 0i64;
        let mut comic_works = 0i64;
        let mut game_works = 0i64;
        let mut mixed_works = 0i64;
        let mut archive_works = 0i64;
        let mut scraped_works = 0i64;
        let mut subtitled_works = 0i64;
        let mut total_size_bytes = 0i64;
        let mut cvs = HashSet::new();
        let mut circles = HashSet::new();
        let mut tags = HashSet::new();

        for w in &unified {
            match w.work_type.as_str() {
                "audio" => audio_works += 1,
                "comic" => comic_works += 1,
                "game" => game_works += 1,
                _ => mixed_works += 1,
            }
            if w.is_archive {
                archive_works += 1;
            }
            if w.metadata_scraped {
                scraped_works += 1;
            }
            if w.has_subtitles {
                subtitled_works += 1;
            }
            total_size_bytes += w.total_size_bytes;
            for cv in &w.cvs {
                if !cv.trim().is_empty() {
                    cvs.insert(cv.clone());
                }
            }
            if let Some(c) = w.circle_name.as_deref() {
                if !c.trim().is_empty() {
                    circles.insert(c.to_string());
                }
            }
            for t in &w.tags {
                if !t.trim().is_empty() {
                    tags.insert(t.clone());
                }
            }
        }

        Ok(LibraryStats {
            total_works: unified.len() as i64,
            audio_works,
            comic_works,
            game_works,
            mixed_works,
            archive_works,
            scraped_works,
            subtitled_works,
            total_cvs: cvs.len() as i64,
            total_circles: circles.len() as i64,
            total_tags: tags.len() as i64,
            total_size_bytes,
        })
    }

    // --- Settings ---

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let glass_mode_row: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'glass_mode'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let normalize_glass = |raw: &str| -> String {
            match raw.trim() {
                "enhanced" => "enhanced".to_string(),
                "off" => "off".to_string(),
                _ => "standard".to_string(),
            }
        };
        match val {
            Some(json) => {
                let raw_val: serde_json::Value =
                    serde_json::from_str(&json).unwrap_or(serde_json::Value::Null);
                let obj = raw_val.as_object();
                let has_proxy_mode = obj.is_some_and(|m| m.contains_key("proxyMode"));
                let has_auto_scrape = obj
                    .is_some_and(|m| m.contains_key("autoScrapeOnScan") || m.contains_key("auto_scrape_on_scan"));
                let has_glass_mode = obj
                    .is_some_and(|m| m.contains_key("glassMode") || m.contains_key("glass_mode"));
                let mut settings: AppSettings =
                    serde_json::from_value(raw_val).unwrap_or_default();
                if !has_proxy_mode && !settings.proxy_url.trim().is_empty() {
                    settings.proxy_mode = "custom".to_string();
                } else if settings.proxy_mode.trim().is_empty() {
                    settings.proxy_mode = "system".to_string();
                }
                if !has_auto_scrape {
                    settings.auto_scrape_on_scan = true;
                }
                if let Some(gm) = glass_mode_row.as_deref() {
                    settings.glass_mode = normalize_glass(gm);
                } else if has_glass_mode {
                    settings.glass_mode = normalize_glass(&settings.glass_mode);
                } else {
                    settings.glass_mode = "standard".to_string();
                }
                Ok(settings)
            }
            None => {
                let mut settings = AppSettings::default();
                if let Some(gm) = glass_mode_row.as_deref() {
                    settings.glass_mode = normalize_glass(gm);
                }
                Ok(settings)
            }
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let glass_mode = match settings.glass_mode.trim() {
            "enhanced" => "enhanced".to_string(),
            "off" => "off".to_string(),
            _ => "standard".to_string(),
        };
        let mut normalized = settings.clone();
        normalized.glass_mode = glass_mode.clone();
        let json = serde_json::to_string(&normalized)?;
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        tx.execute(
            "INSERT INTO settings (key, value) VALUES ('glass_mode', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![glass_mode],
        )?;
        tx.commit()?;
        Ok(())
    }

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
                let pattern = format!("%{}%", trimmed.replace('!', "!!").replace('%', "!%").replace('_', "!_"));
                conditions.push(
                    "(p.work_code LIKE ? ESCAPE '!' OR COALESCE(NULLIF(p.custom_title, ''), p.title) LIKE ? ESCAPE '!' OR p.title LIKE ? ESCAPE '!' OR COALESCE(p.original_title, '') LIKE ? ESCAPE '!' OR COALESCE(p.circle_name, '') LIKE ? ESCAPE '!' OR p.cvs_json LIKE ? ESCAPE '!' OR p.tags_json LIKE ? ESCAPE '!')"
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
                "ORDER BY COALESCE(NULLIF(p.custom_title, ''), p.title) COLLATE NOCASE {}, p.work_code DESC",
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

    // --- Helpers ---

    fn load_unified_works(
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
                        last_track_name: None,
                        last_track_duration_sec: None,
                        last_position_sec: row.get(31)?,
                        metadata_scraped: row.get::<_, i64>(32)? != 0,
                        title_locked: row.get::<_, i64>(35)? != 0,
                        created_at: row.get(33)?,
                        updated_at,
                        cvs: Vec::new(),
                        tags: Vec::new(),
                        collections: Vec::new(),
                        is_cloud_only: false,
                        is_downloaded: false,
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
                        w.is_downloaded = true;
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
                let last_file = conn
                    .query_row(
                        "SELECT id, name, duration_sec FROM work_files
                         WHERE work_id = ?1 AND virtual_path = ?2",
                        params![w.id, vp],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .optional()?;
                if let Some((id, name, duration)) = last_file {
                    w.last_track_id = Some(id);
                    w.last_track_name = Some(name);
                    w.last_track_duration_sec = duration;
                }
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
                last_track_name: None,
                last_track_duration_sec: None,
                last_position_sec: 0.0,
                metadata_scraped: p.metadata_fetched,
                title_locked: p.title_locked,
                created_at,
                updated_at,
                cvs: p.cvs.clone(),
                tags: p.tags.clone(),
                collections: Vec::new(),
                is_cloud_only: true,
                is_downloaded: false,
            });
        }

        Ok(unified)
    }

    fn load_work_cvs(conn: &Connection, work_id: i64) -> Result<Vec<String>> {
        let mut stmt =
            conn.prepare("SELECT name FROM work_cvs WHERE work_id = ?1 ORDER BY name ASC")?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn load_work_tags(conn: &Connection, work_id: i64) -> Result<Vec<String>> {
        let mut stmt =
            conn.prepare("SELECT name FROM work_tags WHERE work_id = ?1 ORDER BY name ASC")?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn load_work_collections(conn: &Connection, work_id: i64) -> Result<Vec<i64>> {
        let mut stmt = conn.prepare(
            "SELECT collection_id FROM collection_works WHERE work_id = ?1 ORDER BY collection_id ASC",
        )?;
        let rows = stmt
            .query_map(params![work_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn load_work_creators(conn: &Connection, work_id: i64, role: &str) -> Result<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT name FROM work_creators WHERE work_id = ?1 AND role = ?2 ORDER BY name ASC",
        )?;
        let rows = stmt
            .query_map(params![work_id, role], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rating_and_favorites_are_independent_across_upgrades() {
        let tmp = tempdir().unwrap();
        let path = tmp.path().join("likes.db");
        let db = Database::open(&path).unwrap();
        db.conn.lock().unwrap().execute_batch(
            "DELETE FROM settings WHERE key='favorites_imported';
             INSERT INTO library_roots (path,name,created_at) VALUES ('/a','A','2026');
             INSERT INTO works (root_id,title,source_path,user_rating,created_at,updated_at)
               VALUES (1,'A','/a/1',5,'2026','2026'),(1,'B','/a/2',3,'2026','2026');
             INSERT INTO dlsite_purchases (work_code,title,work_type,synced_at)
               VALUES ('RJ0123','Cloud','audio','2026');"
        ).unwrap();
        drop(db);
        let db = Database::open(&path).unwrap();
        let q = WorkQuery { only_favorites: Some(true), ..Default::default() };
        assert_eq!(db.list_works(&q, "", "").unwrap().total, 1);
        db.set_favorites(&["local:1".into()], false).unwrap();
        db.set_favorites(&["local:2".into(), "RJ0123".into()], true).unwrap();
        drop(db);
        let db = Database::open(&path).unwrap();
        let liked = db.list_works(&q, "", "").unwrap();
        assert_eq!(liked.total, 2);
        assert!(liked.items.iter().any(|w| w.id == 2 && w.user_rating == 3));
        assert!(liked.items.iter().any(|w| w.is_cloud_only));
        assert_eq!(db.get_work_detail(1, "", "").unwrap().summary.user_rating, 5);
        db.update_work_metadata(2, &WorkMetadataPatch {
            user_rating: Some(0), ..Default::default()
        }).unwrap();
        assert_eq!(db.list_works(&q, "", "").unwrap().total, 2);
    }

    #[test]
    fn large_libraries_page_without_duplicates() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("pages.db")).unwrap();
        db.conn.lock().unwrap().execute_batch(
            "WITH RECURSIVE n(i) AS (
                 SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1001
             )
             INSERT INTO dlsite_purchases (work_code, title, work_type, synced_at)
             SELECT printf('RJ%08d', i), 'Series_100%!', 'audio', '2026-01-01' FROM n;"
        ).unwrap();

        for (limit, sort) in [(120, "title"), (300, "random")] {
            let mut seen = HashSet::new();
            for offset in (0..1001).step_by(limit) {
                let page = db.list_works(&WorkQuery {
                    search: Some("Series_100%!".into()),
                    sort_by: Some(sort.into()),
                    random_seed: Some(42),
                    limit: Some(limit as i64),
                    offset: Some(offset),
                    ..Default::default()
                }, "", "").unwrap();
                assert_eq!(page.total, 1001);
                for work in page.items {
                    assert!(seen.insert(work.id));
                }
            }
            assert_eq!(seen.len(), 1001);
        }

        let mut codes = HashSet::new();
        for offset in [0, 1000] {
            let page = db.list_dlsite_purchases(&DlsitePurchaseQuery {
                search: Some("_100%!".into()),
                sort_by: Some("title".into()),
                limit: Some(1000),
                offset: Some(offset),
                ..Default::default()
            }).unwrap();
            assert_eq!(page.total, 1001);
            for item in page.items {
                assert!(codes.insert(item.work_code));
            }
        }
        assert_eq!(codes.len(), 1001);
    }

    #[test]
    fn unified_library_merges_and_enriches_local_and_cloud_purchases() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("test.db")).unwrap();
        let root = db.add_library_root(&tmp.path().to_string_lossy(), Some("lib".into())).unwrap();

        // Insert unscraped local work RJ01112233 with intentionally doubled MP3+WAV duration
        let (work_id, _) = db
            .upsert_scanned_work(&ScannedWorkInsert {
                root_id: root.id,
                work_code: Some("RJ01112233".into()),
                source_type: "dlsite".into(),
                title: "本地作品".into(),
                work_type: "audio".into(),
                source_path: tmp.path().join("RJ01112233").to_string_lossy().to_string(),
                is_archive: false,
                archive_format: None,
                cover_path: None,
                has_subtitles: false,
                audio_count: 2,
                image_count: 0,
                pdf_count: 0,
                game_exe_count: 0,
                total_duration_sec: 1200.0,
                total_size_bytes: 1000,
                default_launch_target: None,
                inferred_circle: None,
                files: vec![
                    ScannedFileInsert {
                        virtual_path: "WAV/01.wav".into(),
                        name: "01.wav".into(),
                        parent_path: "WAV".into(),
                        is_dir: false,
                        is_archive_container: false,
                        disk_path: Some("C:/dummy/01.wav".into()),
                        archive_path: None,
                        inner_path: None,
                        kind: "audio".into(),
                        size_bytes: 500,
                        duration_sec: Some(600.0),
                        audio_format: Some("WAV".into()),
                        sample_rate: None,
                        bitrate_kbps: None,
                    },
                    ScannedFileInsert {
                        virtual_path: "MP3/01.mp3".into(),
                        name: "01.mp3".into(),
                        parent_path: "MP3".into(),
                        is_dir: false,
                        is_archive_container: false,
                        disk_path: Some("C:/dummy/01.mp3".into()),
                        archive_path: None,
                        inner_path: None,
                        kind: "audio".into(),
                        size_bytes: 500,
                        duration_sec: Some(600.0),
                        audio_format: Some("MP3".into()),
                        sample_rate: None,
                        bitrate_kbps: None,
                    },
                ],
                subtitle_matches: HashMap::new(),
            })
            .unwrap();

        // Recalculate should fix 1200.0 -> 600.0
        db.recalculate_all_audio_durations().unwrap();
        let detail = db.get_work_detail(work_id, "http://127.0.0.1", "tok").unwrap();
        assert!((detail.summary.total_duration_sec - 600.0).abs() < 0.01);
        db.save_media_progress(work_id, detail.files[0].id, 75.0, true).unwrap();

        // Insert DLsite purchases: one matching RJ01112233 + one cloud-only RJ09998877
        db.replace_dlsite_purchases(&[
            DlsitePurchaseInsert {
                work_code: "RJ01112233".into(),
                title: "本地作品（云端标题）".into(),
                work_type: "audio".into(),
                dlsite_work_type: Some("SOU".into()),
                circle_name: Some("测试社团A".into()),
                circle_id: None,
                age_rating: "r18".into(),
                cover_url: Some("https://img.example/a.jpg".into()),
                thumb_url: None,
                purchased_at: Some("2026-10-01".into()),
                release_date: None,
                updated_at: None,
                content_size_bytes: 2048,
                downloadable: true,
                cvs: vec!["声优甲".into()],
                tags: vec!["耳かき".into()],
            },
            DlsitePurchaseInsert {
                work_code: "RJ09998877".into(),
                title: "仅云端作品".into(),
                work_type: "audio".into(),
                dlsite_work_type: Some("SOU".into()),
                circle_name: Some("云端社团B".into()),
                circle_id: None,
                age_rating: "all".into(),
                cover_url: Some("https://img.example/b.jpg".into()),
                thumb_url: None,
                purchased_at: Some("2026-11-01".into()),
                release_date: None,
                updated_at: None,
                content_size_bytes: 4096,
                downloadable: true,
                cvs: vec!["声优乙".into()],
                tags: vec!["睡眠".into(), "耳かき".into()],
            },
        ])
        .unwrap();

        // Unified list should have exactly 2 items (deduplicated)
        let all = db.list_works(&WorkQuery::default(), "http://127.0.0.1", "tok").unwrap();
        assert_eq!(all.total, 2);

        let local_item = all.items.iter().find(|w| w.work_code.as_deref() == Some("RJ01112233")).unwrap();
        assert!(!local_item.is_cloud_only);
        assert!(local_item.is_downloaded);
        assert_eq!(local_item.last_track_id, Some(detail.files[0].id));
        assert_eq!(local_item.last_track_name.as_ref(), Some(&detail.files[0].name));
        assert_eq!(local_item.last_track_duration_sec, Some(600.0));
        assert_eq!(local_item.last_position_sec, 75.0);
        let downloaded = db.list_works(
            &WorkQuery { source_type: Some("downloaded".into()), ..Default::default() },
            "http://127.0.0.1", "tok",
        ).unwrap();
        assert_eq!(downloaded.total, 1);
        assert_eq!(downloaded.items[0].id, work_id);
        assert_eq!(local_item.age_rating, "r18");
        assert_eq!(local_item.circle_name.as_deref(), Some("测试社团A"));
        assert_eq!(local_item.cvs, vec!["声优甲"]);
        assert_eq!(local_item.tags, vec!["耳かき"]);

        let cloud_item = all.items.iter().find(|w| w.work_code.as_deref() == Some("RJ09998877")).unwrap();
        assert!(cloud_item.is_cloud_only);
        assert!(cloud_item.id < 0);
        assert_eq!(cloud_item.age_rating, "all");
        assert_eq!(cloud_item.total_duration_sec, 0.0);

        // Tags facet must include both local-enriched and cloud-only tags
        let tags = db.list_tags().unwrap();
        let ear = tags.iter().find(|t| t.name == "耳かき").unwrap();
        assert_eq!(ear.count, 2);
        let sleep = tags.iter().find(|t| t.name == "睡眠").unwrap();
        assert_eq!(sleep.count, 1);

        // Filtering by cloud-only tag must return the cloud work
        let by_tag = db
            .list_works(
                &WorkQuery {
                    tag: Some("睡眠".into()),
                    ..Default::default()
                },
                "http://127.0.0.1",
                "tok",
            )
            .unwrap();
        assert_eq!(by_tag.total, 1);
        assert!(by_tag.items[0].is_cloud_only);

        // source_type filters
        let local_only = db
            .list_works(
                &WorkQuery {
                    source_type: Some("local_only".into()),
                    ..Default::default()
                },
                "http://127.0.0.1",
                "tok",
            )
            .unwrap();
        assert_eq!(local_only.total, 1);
        let cloud_only = db
            .list_works(
                &WorkQuery {
                    source_type: Some("cloud_only".into()),
                    ..Default::default()
                },
                "http://127.0.0.1",
                "tok",
            )
            .unwrap();
        assert_eq!(cloud_only.total, 1);

        // DLsite purchases list should include local_duration_sec = 600.0 for RJ01112233
        let dl_list = db.list_dlsite_purchases(&DlsitePurchaseQuery::default()).unwrap();
        let dl_local = dl_list.items.iter().find(|p| p.work_code == "RJ01112233").unwrap();
        assert!((dl_local.local_duration_sec - 600.0).abs() < 0.01);
        assert!(!dl_local.local_is_archive);
        for search in ["%", "_", "!"] {
            let result = db.list_dlsite_purchases(&DlsitePurchaseQuery {
                search: Some(search.into()),
                ..Default::default()
            }).unwrap();
            assert_eq!(result.total, 0, "literal query {search}");
        }
    }

    fn sample_meta(title: &str, tags: Vec<&str>) -> ScrapedMetadataUpdate {
        ScrapedMetadataUpdate {
            title: title.into(),
            original_title: None,
            dlsite_work_type: Some("SOU".into()),
            work_type_override: Some("audio".into()),
            circle_name: Some("获取社团".into()),
            circle_id: Some("RG100".into()),
            series_name: Some("测试系列".into()),
            age_rating: "r18".into(),
            release_date: Some("2026-05-01".into()),
            description: Some("作品详细简介".into()),
            cover_path: None,
            sample_images: vec!["https://img.example/s1.jpg".into()],
            dlsite_rating: Some(4.85),
            dlsite_review_count: 120,
            cvs: vec!["声优X".into()],
            tags: tags.into_iter().map(String::from).collect(),
            illustrators: vec!["画师A".into()],
            scenarios: vec!["剧本B".into()],
        }
    }

    #[test]
    fn title_lock_protects_local_and_cloud_titles_and_restores() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("lock.db")).unwrap();
        let root = db
            .add_library_root(&tmp.path().to_string_lossy(), Some("lib".into()))
            .unwrap();

        let (work_id, _) = db
            .upsert_scanned_work(&ScannedWorkInsert {
                root_id: root.id,
                work_code: Some("RJ100001".into()),
                source_type: "dlsite".into(),
                title: "原始本地标题".into(),
                work_type: "audio".into(),
                source_path: tmp.path().join("RJ100001").to_string_lossy().to_string(),
                is_archive: false,
                archive_format: None,
                cover_path: None,
                has_subtitles: false,
                audio_count: 1,
                image_count: 0,
                pdf_count: 0,
                game_exe_count: 0,
                total_duration_sec: 120.0,
                total_size_bytes: 100,
                default_launch_target: None,
                inferred_circle: None,
                files: vec![],
                subtitle_matches: HashMap::new(),
            })
            .unwrap();

        // Unchanged patch.title (e.g. saving workCode/notes from full form) must NOT lock title
        db.update_work_metadata(
            work_id,
            &WorkMetadataPatch {
                title: Some("原始本地标题".into()),
                work_code: Some("RJ100001".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let d0 = db.get_work_detail(work_id, "", "tok").unwrap();
        assert_eq!(d0.summary.title, "原始本地标题");
        assert!(!d0.summary.title_locked);

        // Manual edit via update_work_metadata locks title & preserves original_title
        db.update_work_metadata(
            work_id,
            &WorkMetadataPatch {
                title: Some("我的自定义标题".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let d1 = db.get_work_detail(work_id, "", "tok").unwrap();
        assert_eq!(d1.summary.title, "我的自定义标题");
        assert_eq!(d1.summary.original_title.as_deref(), Some("原始本地标题"));
        assert!(d1.summary.title_locked);

        // Scraping updates tags/description/rating etc., but MUST NOT overwrite locked title
        db.apply_scraped_metadata(work_id, &sample_meta("DLsite官方标题", vec!["标签1", "标签2"]))
            .unwrap();
        let d2 = db.get_work_detail(work_id, "", "tok").unwrap();
        assert_eq!(d2.summary.title, "我的自定义标题");
        assert_eq!(d2.summary.original_title.as_deref(), Some("原始本地标题"));
        assert!(d2.summary.title_locked);
        assert!(d2.summary.metadata_scraped);
        assert_eq!(d2.summary.tags, vec!["标签1", "标签2"]);
        assert_eq!(d2.description.as_deref(), Some("作品详细简介"));

        // Rescanning must also NOT overwrite locked title
        db.upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: Some("RJ100001".into()),
            source_type: "dlsite".into(),
            title: "新扫描标题".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("RJ100001").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 1,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 120.0,
            total_size_bytes: 100,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();
        assert_eq!(
            db.get_work_detail(work_id, "", "tok").unwrap().summary.title,
            "我的自定义标题"
        );

        // Restoring title unlocks and reverts to original_title
        db.update_work_title(work_id, None).unwrap();
        let d3 = db.get_work_detail(work_id, "", "tok").unwrap();
        assert_eq!(d3.summary.title, "原始本地标题");
        assert!(!d3.summary.title_locked);

        // Now scraping updates title normally when unlocked
        db.apply_scraped_metadata(work_id, &sample_meta("DLsite官方标题", vec!["标签3"]))
            .unwrap();
        let d4 = db.get_work_detail(work_id, "", "tok").unwrap();
        assert_eq!(d4.summary.title, "DLsite官方标题");
        assert!(!d4.summary.title_locked);

        // Cloud purchase title lock & restore
        db.replace_dlsite_purchases(&[DlsitePurchaseInsert {
            work_code: "RJ200002".into(),
            title: "Play原始标题".into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: None,
            circle_id: None,
            age_rating: "all".into(),
            cover_url: None,
            thumb_url: None,
            purchased_at: Some("2026-01-01".into()),
            release_date: None,
            updated_at: None,
            content_size_bytes: 512,
            downloadable: true,
            cvs: vec![],
            tags: vec![],
        }])
        .unwrap();

        let locked_p = db
            .update_dlsite_purchase_title("RJ200002", Some("云端自定义标题"))
            .unwrap();
        assert_eq!(locked_p.title, "云端自定义标题");
        assert_eq!(locked_p.original_title.as_deref(), Some("Play原始标题"));
        assert!(locked_p.title_locked);

        // Applying scraped metadata enriches fields and keeps custom title displayed
        db.apply_scraped_purchase_metadata(
            "RJ200002",
            &sample_meta("DLsite云端官方名", vec!["ASMR", "治愈"]),
        )
        .unwrap();
        let fetched_p = db.get_dlsite_purchase("RJ200002").unwrap().unwrap();
        assert_eq!(fetched_p.title, "云端自定义标题");
        assert_eq!(fetched_p.original_title.as_deref(), Some("Play原始标题"));
        assert!(fetched_p.title_locked);
        assert!(fetched_p.metadata_fetched);
        assert_eq!(fetched_p.tags, vec!["ASMR", "治愈"]);
        assert_eq!(fetched_p.description.as_deref(), Some("作品详细简介"));
        assert_eq!(fetched_p.illustrators, vec!["画师A"]);
        assert_eq!(fetched_p.scenarios, vec!["剧本B"]);

        // Search finds cloud work by original_title
        let by_orig = db
            .list_dlsite_purchases(&DlsitePurchaseQuery {
                search: Some("Play原始标题".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_orig.total, 1);

        // Clearing custom title reveals scraped title
        let restored_p = db.update_dlsite_purchase_title("RJ200002", Some("")).unwrap();
        assert_eq!(restored_p.title, "DLsite云端官方名");
        assert!(!restored_p.title_locked);
    }

    #[test]
    fn replace_dlsite_purchases_preserves_enriched_metadata_and_custom_title() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("resync.db")).unwrap();

        let base_item = DlsitePurchaseInsert {
            work_code: "RJ300003".into(),
            title: "Play标题v1".into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: Some("旧社团".into()),
            circle_id: None,
            age_rating: "unknown".into(),
            cover_url: Some("https://img.example/v1.jpg".into()),
            thumb_url: None,
            purchased_at: Some("2026-02-01".into()),
            release_date: None,
            updated_at: None,
            content_size_bytes: 1024,
            downloadable: true,
            cvs: vec![],
            tags: vec![],
        };
        db.replace_dlsite_purchases(&[base_item]).unwrap();
        db.update_dlsite_purchase_title("RJ300003", Some("手动命名")).unwrap();
        db.apply_scraped_purchase_metadata(
            "RJ300003",
            &sample_meta("DLsite完整标题", vec!["耳语", "催眠"]),
        )
        .unwrap();

        // Re-sync with sparse Play payload
        db.replace_dlsite_purchases(&[DlsitePurchaseInsert {
            work_code: "RJ300003".into(),
            title: "Play标题v2".into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: None,
            circle_id: None,
            age_rating: "unknown".into(),
            cover_url: Some("https://img.example/v2.jpg".into()),
            thumb_url: None,
            purchased_at: Some("2026-02-01".into()),
            release_date: None,
            updated_at: Some("2026-03-01".into()),
            content_size_bytes: 2048,
            downloadable: true,
            cvs: vec![],
            tags: vec![],
        }])
        .unwrap();

        let p = db.get_dlsite_purchase("RJ300003").unwrap().unwrap();
        assert_eq!(p.title, "手动命名");
        assert!(p.title_locked);
        assert!(p.metadata_fetched);
        assert_eq!(p.original_title.as_deref(), Some("Play标题v1"));
        assert_eq!(p.tags, vec!["耳语", "催眠"]);
        assert_eq!(p.cvs, vec!["声优X"]);
        assert_eq!(p.description.as_deref(), Some("作品详细简介"));
        assert_eq!(p.dlsite_rating, Some(4.85));
        assert_eq!(p.dlsite_review_count, 120);
        assert_eq!(p.illustrators, vec!["画师A"]);
        assert_eq!(p.scenarios, vec!["剧本B"]);
        assert_eq!(p.cover_url.as_deref(), Some("https://img.example/v2.jpg"));
        assert_eq!(p.content_size_bytes, 2048);

        // Clearing custom title shows preserved DLsite title (not Play标题v2)
        let unlocked = db.update_dlsite_purchase_title("RJ300003", None).unwrap();
        assert_eq!(unlocked.title, "DLsite完整标题");
    }

    #[test]
    fn unfetched_targets_and_counts_cover_local_and_cloud_deduplicated() {
        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("targets.db")).unwrap();
        let root = db
            .add_library_root(&tmp.path().to_string_lossy(), Some("lib".into()))
            .unwrap();

        // Local unscraped RJ400001
        let (local1, _) = db
            .upsert_scanned_work(&ScannedWorkInsert {
                root_id: root.id,
                work_code: Some("rj400001".into()),
                source_type: "dlsite".into(),
                title: "本地未获取".into(),
                work_type: "audio".into(),
                source_path: tmp.path().join("RJ400001").to_string_lossy().to_string(),
                is_archive: false,
                archive_format: None,
                cover_path: None,
                has_subtitles: false,
                audio_count: 1,
                image_count: 0,
                pdf_count: 0,
                game_exe_count: 0,
                total_duration_sec: 10.0,
                total_size_bytes: 10,
                default_launch_target: None,
                inferred_circle: None,
                files: vec![],
                subtitle_matches: HashMap::new(),
            })
            .unwrap();

        // Local scraped RJ400002
        let (local2, _) = db
            .upsert_scanned_work(&ScannedWorkInsert {
                root_id: root.id,
                work_code: Some("RJ400002".into()),
                source_type: "dlsite".into(),
                title: "本地已获取".into(),
                work_type: "audio".into(),
                source_path: tmp.path().join("RJ400002").to_string_lossy().to_string(),
                is_archive: false,
                archive_format: None,
                cover_path: None,
                has_subtitles: false,
                audio_count: 1,
                image_count: 0,
                pdf_count: 0,
                game_exe_count: 0,
                total_duration_sec: 10.0,
                total_size_bytes: 10,
                default_launch_target: None,
                inferred_circle: None,
                files: vec![],
                subtitle_matches: HashMap::new(),
            })
            .unwrap();
        db.apply_scraped_metadata(local2, &sample_meta("已获取", vec!["t"]))
            .unwrap();

        // Local without work_code (not eligible)
        db.upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: None,
            source_type: "local".into(),
            title: "无编号作品".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("NOCODE").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 1,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 10.0,
            total_size_bytes: 10,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();

        // Cloud purchases: RJ400001 (dup with local), RJ400003 (cloud unfetched), RJ400004 (cloud fetched)
        let mk = |code: &str, title: &str| DlsitePurchaseInsert {
            work_code: code.into(),
            title: title.into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: None,
            circle_id: None,
            age_rating: "all".into(),
            cover_url: None,
            thumb_url: None,
            purchased_at: Some("2026-01-01".into()),
            release_date: None,
            updated_at: None,
            content_size_bytes: 10,
            downloadable: true,
            cvs: vec![],
            tags: vec![],
        };
        db.replace_dlsite_purchases(&[
            mk("RJ400001", "云端重复"),
            mk("RJ400003", "云端未获取"),
            mk("RJ400004", "云端已获取"),
        ])
        .unwrap();
        db.apply_scraped_purchase_metadata("RJ400004", &sample_meta("云端已获取详情", vec!["c1"]))
            .unwrap();

        let targets = db.list_unfetched_metadata_targets().unwrap();
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0].local_work_id, Some(local1));
        assert_eq!(targets[0].work_code, "RJ400001");
        assert_eq!(targets[1].local_work_id, None);
        assert_eq!(targets[1].work_code, "RJ400003");

        let (remaining, eligible) = db.get_metadata_fetch_counts().unwrap();
        assert_eq!(remaining, 2);
        assert_eq!(eligible, 4);

        // Unified library reflects metadata_fetched on cloud-only items & exposes cloud tags
        let unified = db.list_works(&WorkQuery::default(), "", "tok").unwrap();
        let c3 = unified
            .items
            .iter()
            .find(|w| w.work_code.as_deref() == Some("RJ400003"))
            .unwrap();
        assert!(!c3.metadata_scraped);
        let c4 = unified
            .items
            .iter()
            .find(|w| w.work_code.as_deref() == Some("RJ400004"))
            .unwrap();
        assert!(c4.metadata_scraped);
        assert_eq!(c4.dlsite_rating, Some(4.85));
        assert!(db.list_tags().unwrap().iter().any(|t| t.name == "c1"));
    }

    #[test]
    fn app_settings_defaults_and_glass_mode_persistence() {
        let defaults = AppSettings::default();
        assert!(defaults.auto_scrape_on_scan);
        assert_eq!(defaults.glass_mode, "standard");

        let tmp = tempdir().unwrap();
        let db = Database::open(&tmp.path().join("settings.db")).unwrap();

        // Missing autoScrapeOnScan / glassMode keys in legacy app_settings JSON default properly
        {
            let conn = db.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)",
                params![r#"{"dlsiteLocale":"ja_JP","proxyUrl":"","scrapeDelayMs":500,"cacheMaxMb":256,"theme":"dark"}"#],
            )
            .unwrap();
        }
        let loaded = db.get_settings().unwrap();
        assert!(loaded.auto_scrape_on_scan);
        assert_eq!(loaded.glass_mode, "standard");

        // Saving persists glass_mode row under key 'glass_mode'
        let mut updated = loaded.clone();
        updated.glass_mode = "enhanced".into();
        updated.auto_scrape_on_scan = false;
        db.save_settings(&updated).unwrap();

        let reloaded = db.get_settings().unwrap();
        assert_eq!(reloaded.glass_mode, "enhanced");
        assert!(!reloaded.auto_scrape_on_scan);

        let raw_glass: String = db
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT value FROM settings WHERE key = 'glass_mode'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(raw_glass, "enhanced");
    }
}
