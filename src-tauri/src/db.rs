//! SQLite connection and shared records. The domain modules extend the same
//! Database so callers and transactions continue to use one connection.
use anyhow::{Context, Result};
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

mod catalog;
mod dlsite;
mod media;
mod metadata;
mod scan;
mod schema;
mod settings;
mod unified;
mod works;

#[cfg(test)]
mod tests;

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
}
