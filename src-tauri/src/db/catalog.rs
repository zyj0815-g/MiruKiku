use super::Database;
use crate::models::{Collection, FacetItem, LibraryStats};
use anyhow::Result;
use chrono::Utc;
use rusqlite::params;
use std::collections::{HashMap, HashSet};

impl Database {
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
}
