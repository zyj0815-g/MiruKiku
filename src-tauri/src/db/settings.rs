use super::Database;
use crate::models::AppSettings;
use anyhow::Result;
use rusqlite::{params, OptionalExtension};

impl Database {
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
}
