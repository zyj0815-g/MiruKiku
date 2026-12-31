use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryRoot {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub work_count: i64,
    pub last_scanned_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSummary {
    pub id: i64,
    pub root_id: i64,
    pub work_code: Option<String>,
    pub source_type: String, // "dlsite" | "local"
    pub title: String,
    pub original_title: Option<String>,
    pub work_type: String, // "audio" | "comic" | "game" | "mixed"
    pub dlsite_work_type: Option<String>,
    pub circle_name: Option<String>,
    pub circle_id: Option<String>,
    pub series_name: Option<String>,
    pub age_rating: String, // "all" | "r15" | "r18" | "unknown"
    pub release_date: Option<String>,
    pub cover_url: Option<String>,
    pub source_path: String,
    pub is_archive: bool,
    pub archive_format: Option<String>,
    pub has_subtitles: bool,
    pub audio_count: i64,
    pub image_count: i64,
    pub pdf_count: i64,
    pub game_exe_count: i64,
    pub total_duration_sec: f64,
    pub total_size_bytes: i64,
    pub dlsite_rating: Option<f64>,
    pub dlsite_review_count: i64,
    pub user_rating: i64,
    pub progress_status: String, // "unplayed" | "in_progress" | "completed" | "on_hold" | "wishlist"
    pub play_count: i64,
    pub last_played_at: Option<String>,
    pub last_track_id: Option<i64>,
    pub last_track_name: Option<String>,
    pub last_track_duration_sec: Option<f64>,
    pub last_position_sec: f64,
    pub metadata_scraped: bool,
    #[serde(default)]
    pub title_locked: bool,
    pub created_at: String,
    pub updated_at: String,
    pub cvs: Vec<String>,
    pub tags: Vec<String>,
    pub collections: Vec<i64>,
    #[serde(default)]
    pub is_cloud_only: bool,
    #[serde(default)]
    pub is_downloaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkDetail {
    #[serde(flatten)]
    pub summary: WorkSummary,
    pub description: Option<String>,
    pub notes: String,
    pub launch_target: Option<String>,
    pub sample_images: Vec<String>,
    pub illustrators: Vec<String>,
    pub scenarios: Vec<String>,
    pub files: Vec<MediaEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntry {
    pub id: i64,
    pub work_id: i64,
    pub virtual_path: String,
    pub name: String,
    pub parent_path: String,
    pub is_dir: bool,
    pub is_archive_container: bool,
    pub archive_path: Option<String>,
    pub inner_path: Option<String>,
    pub kind: String, // "dir" | "archive" | "audio" | "image" | "pdf" | "subtitle" | "text" | "executable" | "other"
    pub size_bytes: i64,
    pub duration_sec: Option<f64>,
    pub audio_format: Option<String>,
    pub sample_rate: Option<i64>,
    pub bitrate_kbps: Option<i64>,
    pub matched_subtitle_id: Option<i64>,
    pub media_url: Option<String>,
    pub last_position: f64, // seconds for audio, page number (1-indexed) for comic/pdf
    #[serde(default)]
    pub mounted_subtitle_path: Option<String>,
    #[serde(default)]
    pub mounted_subtitle_name: Option<String>,
    #[serde(default)]
    pub remote_work_code: Option<String>,
    #[serde(default)]
    pub remote_optimized_name: Option<String>,
    #[serde(default)]
    pub remote_revision: Option<String>,
    #[serde(default)]
    pub is_scrambled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub index: usize,
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedSubtitle {
    pub file_id: i64,
    pub file_name: String,
    pub format: String, // "lrc" | "vtt" | "srt"
    pub encoding: String,
    pub cues: Vec<SubtitleCue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub color: String,
    pub work_count: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FacetItem {
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub total_works: i64,
    pub audio_works: i64,
    pub comic_works: i64,
    pub game_works: i64,
    pub mixed_works: i64,
    pub archive_works: i64,
    pub scraped_works: i64,
    pub subtitled_works: i64,
    pub total_cvs: i64,
    pub total_circles: i64,
    pub total_tags: i64,
    pub total_size_bytes: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkQuery {
    pub search: Option<String>,
    pub work_type: Option<String>,
    pub cv: Option<String>,
    pub circle: Option<String>,
    pub tag: Option<String>,
    pub age_rating: Option<String>,
    pub progress_status: Option<String>,
    pub min_rating: Option<i64>,
    pub collection_id: Option<i64>,
    pub source_type: Option<String>,
    pub has_subtitles: Option<bool>,
    pub is_archive: Option<bool>,
    pub only_recent: Option<bool>,
    pub only_favorites: Option<bool>,
    pub random_seed: Option<u64>,
    pub sort_by: Option<String>, // "created_at" | "release_date" | "last_played_at" | "user_rating" | "dlsite_rating" | "work_code" | "title" | "random"
    pub sort_dir: Option<String>, // "asc" | "desc"
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkListResponse {
    pub items: Vec<WorkSummary>,
    pub total: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkMetadataPatch {
    pub title: Option<String>,
    pub work_code: Option<String>,
    pub source_type: Option<String>,
    pub work_type: Option<String>,
    pub circle_name: Option<String>,
    pub series_name: Option<String>,
    pub age_rating: Option<String>,
    pub release_date: Option<String>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub user_rating: Option<i64>,
    pub progress_status: Option<String>,
    pub launch_target: Option<String>,
    pub cvs: Option<Vec<String>>,
    pub tags: Option<Vec<String>>,
    pub illustrators: Option<Vec<String>>,
    pub scenarios: Option<Vec<String>>,
}

fn default_proxy_mode() -> String {
    "system".to_string()
}

fn default_accent_color() -> String {
    "#0071e3".to_string()
}

fn default_glass_mode() -> String {
    "standard".to_string()
}

fn default_auto_scrape_on_scan() -> bool {
    true
}

fn default_shortcuts() -> HashMap<String, String> {
    HashMap::new()
}

fn default_global_hotkeys() -> HashMap<String, String> {
    let mut map = HashMap::new();
    map.insert("togglePlay".to_string(), "Ctrl+Alt+Space".to_string());
    map.insert("prevTrack".to_string(), "Ctrl+Alt+ArrowLeft".to_string());
    map.insert("nextTrack".to_string(), "Ctrl+Alt+ArrowRight".to_string());
    map
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub dlsite_locale: String, // "zh_CN" | "zh_TW" | "ja_JP" | "en_US"
    #[serde(default = "default_proxy_mode")]
    pub proxy_mode: String,    // "system" | "direct" | "custom"
    pub proxy_url: String,
    pub scrape_delay_ms: u64,
    pub cache_max_mb: u64,
    pub theme: String, // "system" | "dark" | "light"
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default = "default_glass_mode")]
    pub glass_mode: String, // "standard" | "enhanced" | "off"
    #[serde(default = "default_auto_scrape_on_scan")]
    pub auto_scrape_on_scan: bool,
    #[serde(default)]
    pub download_dir: String,
    #[serde(default = "default_shortcuts")]
    pub shortcuts: HashMap<String, String>,
    #[serde(default)]
    pub global_hotkeys_enabled: bool,
    #[serde(default = "default_global_hotkeys")]
    pub global_hotkeys: HashMap<String, String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            dlsite_locale: "zh_CN".to_string(),
            proxy_mode: "system".to_string(),
            proxy_url: String::new(),
            scrape_delay_ms: 800,
            cache_max_mb: 512,
            theme: "system".to_string(),
            accent_color: default_accent_color(),
            glass_mode: default_glass_mode(),
            auto_scrape_on_scan: true,
            download_dir: String::new(),
            shortcuts: default_shortcuts(),
            global_hotkeys_enabled: false,
            global_hotkeys: default_global_hotkeys(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskbarPlaybackState {
    pub has_track: bool,
    pub is_playing: bool,
    pub progress_ratio: f64,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalHotkeySyncResult {
    pub registered: Vec<String>,
    pub conflicts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub root_id: i64,
    pub root_path: String,
    pub works_added: usize,
    pub works_updated: usize,
    pub files_indexed: usize,
    pub archives_indexed: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeResult {
    pub work_id: i64,
    pub work_code: String,
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchScrapeReport {
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub results: Vec<ScrapeResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaServerInfo {
    pub base_url: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextPreview {
    pub file_id: i64,
    pub file_name: String,
    pub encoding: String,
    pub content: String,
}

// --- DLsite Account, Purchases, Play & Mounted Subtitles ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredCookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    pub secure: bool,
    pub http_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredDlsiteSession {
    pub customer_id: Option<String>,
    pub logged_in_at: String,
    pub cookies: Vec<StoredCookie>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsiteAccountStatus {
    pub logged_in: bool,
    pub customer_id: Option<String>,
    pub logged_in_at: Option<String>,
    pub purchase_count: i64,
    pub last_synced_at: Option<String>,
    pub login_window_open: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataFetchProgress {
    pub running: bool,
    pub cancelled: bool,
    pub total: usize,
    pub completed: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub current_code: Option<String>,
    pub current_title: Option<String>,
    pub unfetched_remaining: usize,
    pub total_eligible: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsitePurchasedWork {
    pub work_code: String,
    pub title: String,
    #[serde(default)]
    pub original_title: Option<String>,
    #[serde(default)]
    pub title_locked: bool,
    #[serde(default)]
    pub metadata_fetched: bool,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub dlsite_rating: Option<f64>,
    #[serde(default)]
    pub dlsite_review_count: i64,
    #[serde(default)]
    pub illustrators: Vec<String>,
    #[serde(default)]
    pub scenarios: Vec<String>,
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
    pub local_work_id: Option<i64>,
    pub local_source_path: Option<String>,
    pub mounted_subtitle_count: i64,
    #[serde(default)]
    pub local_duration_sec: f64,
    #[serde(default)]
    pub local_is_archive: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsitePurchaseQuery {
    pub search: Option<String>,
    pub work_type: Option<String>,
    pub age_rating: Option<String>,
    pub local_status: Option<String>, // "all" | "local" | "cloud_only"
    pub sort_by: Option<String>,      // "purchased_at" | "release_date" | "title" | "work_code" | "content_size_bytes"
    pub sort_dir: Option<String>,     // "asc" | "desc"
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsitePurchaseListResponse {
    pub items: Vec<DlsitePurchasedWork>,
    pub total: i64,
    pub local_count: i64,
    pub cloud_only_count: i64,
    pub last_synced_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsiteSyncReport {
    pub total_sales: usize,
    pub synced_works: usize,
    pub matched_local: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MountedSubtitle {
    pub work_key: String,
    pub track_vpath: String,
    pub subtitle_path: String,
    pub subtitle_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMatchInput {
    pub virtual_path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchMountSubtitleReport {
    pub matched: usize,
    pub total_subtitles_found: usize,
    pub mappings: Vec<MountedSubtitle>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DlsitePlayTreeResponse {
    pub work_code: String,
    pub playable: bool,
    pub message: Option<String>,
    pub revision: Option<String>,
    pub files: Vec<MediaEntry>,
    pub mounted_subtitles: Vec<MountedSubtitle>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTaskState {
    pub work_code: String,
    pub title: String,
    pub status: String, // "queued" | "resolving" | "downloading" | "scanning" | "completed" | "failed" | "cancelled"
    pub target_dir: String,
    pub current_file: Option<String>,
    pub part_index: usize,
    pub total_parts: usize,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bps: u64,
    pub saved_paths: Vec<String>,
    pub local_work_id: Option<i64>,
    pub error: Option<String>,
}
