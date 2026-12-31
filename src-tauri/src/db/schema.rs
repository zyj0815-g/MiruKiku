use super::Database;
use anyhow::Result;
use rusqlite::Connection;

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

impl Database {
    pub(super) fn init_schema(&self) -> Result<()> {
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
}
