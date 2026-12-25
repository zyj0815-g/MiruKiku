use crate::archive::read_archive_entry_bytes;
use crate::db::Database;
use crate::dlsite::fetch_dlsite_metadata;
use crate::dlsite_play::{
    fetch_play_tree, fetch_purchased_works, parse_cookie_header_string, run_download_job,
    validate_and_finalize_session, DlsitePlayCache, DownloadManager,
};
use crate::models::{
    AppSettings, BatchMountSubtitleReport, BatchScrapeReport, Collection, DlsiteAccountStatus,
    DlsitePlayTreeResponse, DlsitePurchaseListResponse, DlsitePurchaseQuery, DlsitePurchasedWork,
    DlsiteSyncReport, DownloadTaskState, FacetItem, LibraryRoot, LibraryStats, MediaServerInfo,
    MetadataFetchProgress, MountedSubtitle, ParsedSubtitle, ScanReport, ScrapeResult,
    StoredCookie, TextPreview, TrackMatchInput, WorkDetail, WorkListResponse, WorkMetadataPatch,
    WorkQuery,
};
use crate::scanner::scan_library_root;
use crate::subtitle::{decode_text_auto, normalize_stem_for_match, parse_subtitle};
use anyhow::{anyhow, Result};
use rand::Rng;
use regex::Regex;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::Emitter;
use walkdir::WalkDir;

pub struct AppService {
    pub db: Arc<Database>,
    pub data_dir: PathBuf,
    pub covers_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub media_base_url: String,
    pub media_token: String,
    pub play_cache: Arc<DlsitePlayCache>,
    pub download_manager: Arc<DownloadManager>,
    fetch_running: AtomicBool,
    fetch_cancel: AtomicBool,
    fetch_progress: Mutex<MetadataFetchProgress>,
    app_handle: Mutex<Option<tauri::AppHandle>>,
}

impl AppService {
    pub fn generate_token() -> String {
        let mut rng = rand::thread_rng();
        let bytes: [u8; 16] = rng.gen();
        hex::encode(bytes)
    }

    pub fn new(
        data_dir: PathBuf,
        cache_dir: PathBuf,
        media_base_url: String,
        media_token: String,
    ) -> Result<Self> {
        fs::create_dir_all(&data_dir)?;
        fs::create_dir_all(&cache_dir)?;
        let covers_dir = data_dir.join("covers");
        fs::create_dir_all(&covers_dir)?;

        let db_path = data_dir.join("mirukiku.db");
        let db = Arc::new(Database::open(&db_path)?);
        Ok(Self {
            db,
            data_dir,
            covers_dir,
            cache_dir,
            media_base_url,
            media_token,
            play_cache: Arc::new(DlsitePlayCache::new()),
            download_manager: Arc::new(DownloadManager::new()),
            fetch_running: AtomicBool::new(false),
            fetch_cancel: AtomicBool::new(false),
            fetch_progress: Mutex::new(MetadataFetchProgress::default()),
            app_handle: Mutex::new(None),
        })
    }

    pub fn with_db(
        db: Arc<Database>,
        data_dir: PathBuf,
        cache_dir: PathBuf,
        media_base_url: String,
        media_token: String,
        play_cache: Arc<DlsitePlayCache>,
    ) -> Result<Self> {
        let covers_dir = data_dir.join("covers");
        fs::create_dir_all(&covers_dir)?;
        fs::create_dir_all(&cache_dir)?;
        Ok(Self {
            db,
            data_dir,
            covers_dir,
            cache_dir,
            media_base_url,
            media_token,
            play_cache,
            download_manager: Arc::new(DownloadManager::new()),
            fetch_running: AtomicBool::new(false),
            fetch_cancel: AtomicBool::new(false),
            fetch_progress: Mutex::new(MetadataFetchProgress::default()),
            app_handle: Mutex::new(None),
        })
    }

    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(handle);
        }
    }

    pub fn media_server_info(&self) -> MediaServerInfo {
        MediaServerInfo {
            base_url: self.media_base_url.clone(),
            token: self.media_token.clone(),
        }
    }

    pub fn list_library_roots(&self) -> Result<Vec<LibraryRoot>> {
        self.db.list_library_roots()
    }

    pub fn add_library_root(&self, path: String, name: Option<String>) -> Result<LibraryRoot> {
        let p = Path::new(path.trim());
        if !p.exists() || !p.is_dir() {
            return Err(anyhow!("所选路径不是有效目录: {}", path));
        }
        let canonical = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        self.db
            .add_library_root(&canonical.to_string_lossy(), name)
    }

    pub fn remove_library_root(&self, root_id: i64) -> Result<()> {
        self.db.remove_library_root(root_id)
    }

    pub fn scan_root(&self, root_id: i64) -> Result<ScanReport> {
        scan_library_root(&self.db, root_id, &self.covers_dir)
    }

    pub fn scan_all_roots(&self) -> Result<Vec<ScanReport>> {
        let roots = self.db.list_library_roots()?;
        let mut reports = Vec::with_capacity(roots.len());
        for r in roots {
            reports.push(scan_library_root(&self.db, r.id, &self.covers_dir)?);
        }
        Ok(reports)
    }

    pub fn list_works(&self, query: WorkQuery) -> Result<WorkListResponse> {
        self.db
            .list_works(&query, &self.media_base_url, &self.media_token)
    }

    pub fn get_work_detail(&self, work_id: i64) -> Result<WorkDetail> {
        self.db
            .get_work_detail(work_id, &self.media_base_url, &self.media_token)
    }

    pub fn update_work_metadata(
        &self,
        work_id: i64,
        patch: WorkMetadataPatch,
    ) -> Result<WorkDetail> {
        self.db.update_work_metadata(work_id, &patch)?;
        self.get_work_detail(work_id)
    }

    pub fn update_work_title(
        &self,
        work_id: i64,
        title: Option<String>,
    ) -> Result<WorkDetail> {
        self.db.update_work_title(work_id, title.as_deref())?;
        self.get_work_detail(work_id)
    }

    pub fn update_dlsite_purchase_title(
        &self,
        work_code: String,
        title: Option<String>,
    ) -> Result<DlsitePurchasedWork> {
        self.db
            .update_dlsite_purchase_title(&work_code, title.as_deref())
    }

    pub fn set_work_cover_from_file(&self, work_id: i64, image_path: String) -> Result<WorkDetail> {
        let src = Path::new(&image_path);
        if !src.exists() {
            return Err(anyhow!("图片文件不存在: {}", image_path));
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg")
            .to_lowercase();
        let dest = self
            .covers_dir
            .join(format!("custom_{}_{}.{}", work_id, uuid::Uuid::new_v4(), ext));
        fs::copy(src, &dest)?;
        self.db
            .update_work_cover(work_id, &dest.to_string_lossy())?;
        self.get_work_detail(work_id)
    }

    pub fn set_work_cover_from_entry(&self, work_id: i64, file_id: i64) -> Result<WorkDetail> {
        let rec = self.db.get_file_record(file_id)?;
        let bytes = self.read_file_record_bytes(&rec)?;
        let ext = Path::new(&rec.name)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg")
            .to_lowercase();
        let dest = self
            .covers_dir
            .join(format!("entry_{}_{}.{}", work_id, uuid::Uuid::new_v4(), ext));
        fs::write(&dest, bytes)?;
        self.db
            .update_work_cover(work_id, &dest.to_string_lossy())?;
        self.get_work_detail(work_id)
    }

    pub fn delete_work(&self, work_id: i64) -> Result<()> {
        self.db.delete_work(work_id)
    }

    pub async fn scrape_work_metadata(
        &self,
        work_id: i64,
        override_code: Option<String>,
    ) -> Result<ScrapeResult> {
        let (existing_code, _) = self.db.get_work_code_and_path(work_id)?;
        let code = override_code
            .map(|c| c.trim().to_uppercase())
            .filter(|c| !c.is_empty())
            .or(existing_code)
            .ok_or_else(|| anyhow!("该作品尚未设置 RJ/BJ/VJ 编号，请先在编辑中填入作品号。"))?;

        // Persist code if overridden
        let mut patch = WorkMetadataPatch::default();
        patch.work_code = Some(code.clone());
        self.db.update_work_metadata(work_id, &patch)?;

        let settings = self.db.get_settings()?;
        match fetch_dlsite_metadata(&code, &settings, &self.covers_dir).await {
            Ok(meta) => {
                self.db.apply_scraped_metadata(work_id, &meta)?;
                let _ = self.db.apply_scraped_purchase_metadata(&code, &meta);
                Ok(ScrapeResult {
                    work_id,
                    work_code: code,
                    success: true,
                    message: format!("已获取 DLsite 资料：{}", meta.title),
                })
            }
            Err(e) => Ok(ScrapeResult {
                work_id,
                work_code: code,
                success: false,
                message: e.to_string(),
            }),
        }
    }

    pub async fn scrape_dlsite_purchase_metadata(&self, work_code: String) -> Result<ScrapeResult> {
        let code = work_code.trim().to_uppercase();
        if code.is_empty() {
            return Err(anyhow!("作品编号不能为空。"));
        }
        let settings = self.db.get_settings()?;
        match fetch_dlsite_metadata(&code, &settings, &self.covers_dir).await {
            Ok(meta) => {
                self.db.apply_scraped_purchase_metadata(&code, &meta)?;
                if let Some(local_id) = self.db.find_local_work_id_by_code(&code)? {
                    let _ = self.db.apply_scraped_metadata(local_id, &meta);
                }
                Ok(ScrapeResult {
                    work_id: 0,
                    work_code: code,
                    success: true,
                    message: format!("已获取 DLsite 资料：{}", meta.title),
                })
            }
            Err(e) => Ok(ScrapeResult {
                work_id: 0,
                work_code: code,
                success: false,
                message: e.to_string(),
            }),
        }
    }

    fn emit_fetch_progress(
        &self,
        app_override: Option<&tauri::AppHandle>,
        progress: &MetadataFetchProgress,
    ) {
        if let Some(handle) = app_override {
            let _ = handle.emit("metadata:fetch-progress", progress);
            return;
        }
        if let Ok(guard) = self.app_handle.lock() {
            if let Some(handle) = guard.as_ref() {
                let _ = handle.emit("metadata:fetch-progress", progress);
            }
        }
    }

    pub fn get_metadata_fetch_progress(&self) -> Result<MetadataFetchProgress> {
        if !self.fetch_running.load(Ordering::SeqCst) {
            let (unfetched_remaining, total_eligible) = self.db.get_metadata_fetch_counts()?;
            let mut guard = self.fetch_progress.lock().unwrap();
            guard.running = false;
            guard.unfetched_remaining = unfetched_remaining;
            guard.total_eligible = total_eligible;
            return Ok(guard.clone());
        }
        Ok(self.fetch_progress.lock().unwrap().clone())
    }

    pub fn cancel_metadata_fetch_queue(&self) -> Result<MetadataFetchProgress> {
        if self.fetch_running.load(Ordering::SeqCst) {
            self.fetch_cancel.store(true, Ordering::SeqCst);
            let mut guard = self.fetch_progress.lock().unwrap();
            guard.cancelled = true;
            let snapshot = guard.clone();
            drop(guard);
            self.emit_fetch_progress(None, &snapshot);
            return Ok(snapshot);
        }
        self.get_metadata_fetch_progress()
    }

    pub fn start_metadata_fetch_queue(
        self: &Arc<Self>,
        app_handle: Option<tauri::AppHandle>,
        force_manual: bool,
    ) -> Result<MetadataFetchProgress> {
        let settings = self.db.get_settings()?;
        if !force_manual && !settings.auto_scrape_on_scan {
            return self.get_metadata_fetch_progress();
        }
        if self
            .fetch_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Ok(self.fetch_progress.lock().unwrap().clone());
        }

        let targets_res = (|| -> Result<_> {
            let targets = self.db.list_unfetched_metadata_targets()?;
            let counts = self.db.get_metadata_fetch_counts()?;
            Ok((targets, counts))
        })();

        let (targets, (unfetched_remaining, total_eligible)) = match targets_res {
            Ok(v) => v,
            Err(e) => {
                self.fetch_running.store(false, Ordering::SeqCst);
                return Err(e);
            }
        };

        if targets.is_empty() {
            self.fetch_cancel.store(false, Ordering::SeqCst);
            self.fetch_running.store(false, Ordering::SeqCst);
            let snapshot = MetadataFetchProgress {
                running: false,
                cancelled: false,
                total: 0,
                completed: 0,
                succeeded: 0,
                failed: 0,
                current_code: None,
                current_title: None,
                unfetched_remaining: 0,
                total_eligible,
            };
            *self.fetch_progress.lock().unwrap() = snapshot.clone();
            return Ok(snapshot);
        }

        self.fetch_cancel.store(false, Ordering::SeqCst);
        let initial = MetadataFetchProgress {
            running: true,
            cancelled: false,
            total: targets.len(),
            completed: 0,
            succeeded: 0,
            failed: 0,
            current_code: Some(targets[0].work_code.clone()),
            current_title: Some(targets[0].title.clone()),
            unfetched_remaining,
            total_eligible,
        };
        *self.fetch_progress.lock().unwrap() = initial.clone();
        self.emit_fetch_progress(app_handle.as_ref(), &initial);

        let svc = self.clone();
        let app_bg = app_handle;
        tauri::async_runtime::spawn(async move {
            let mut completed = 0usize;
            let mut succeeded = 0usize;
            let mut failed = 0usize;
            let total = targets.len();

            for (idx, target) in targets.into_iter().enumerate() {
                if svc.fetch_cancel.load(Ordering::SeqCst) {
                    break;
                }
                if idx > 0 {
                    let delay_ms = svc
                        .db
                        .get_settings()
                        .map(|s| s.scrape_delay_ms.max(200))
                        .unwrap_or(800);
                    let mut slept = 0u64;
                    while slept < delay_ms {
                        if svc.fetch_cancel.load(Ordering::SeqCst) {
                            break;
                        }
                        let slice = (delay_ms - slept).min(100);
                        tokio::time::sleep(Duration::from_millis(slice)).await;
                        slept += slice;
                    }
                    if svc.fetch_cancel.load(Ordering::SeqCst) {
                        break;
                    }
                }

                let (cur_rem, cur_elig) = svc
                    .db
                    .get_metadata_fetch_counts()
                    .unwrap_or((total.saturating_sub(completed), total_eligible));
                let cur_progress = MetadataFetchProgress {
                    running: true,
                    cancelled: false,
                    total,
                    completed,
                    succeeded,
                    failed,
                    current_code: Some(target.work_code.clone()),
                    current_title: Some(target.title.clone()),
                    unfetched_remaining: cur_rem,
                    total_eligible: cur_elig,
                };
                *svc.fetch_progress.lock().unwrap() = cur_progress.clone();
                svc.emit_fetch_progress(app_bg.as_ref(), &cur_progress);

                let ok = if let Some(work_id) = target.local_work_id {
                    svc.scrape_work_metadata(work_id, Some(target.work_code.clone()))
                        .await
                        .map(|r| r.success)
                        .unwrap_or(false)
                } else {
                    svc.scrape_dlsite_purchase_metadata(target.work_code.clone())
                        .await
                        .map(|r| r.success)
                        .unwrap_or(false)
                };

                completed += 1;
                if ok {
                    succeeded += 1;
                } else {
                    failed += 1;
                }

                let (rem, elig) = svc
                    .db
                    .get_metadata_fetch_counts()
                    .unwrap_or((total.saturating_sub(completed), total_eligible));
                let step_progress = MetadataFetchProgress {
                    running: true,
                    cancelled: svc.fetch_cancel.load(Ordering::SeqCst),
                    total,
                    completed,
                    succeeded,
                    failed,
                    current_code: Some(target.work_code),
                    current_title: Some(target.title),
                    unfetched_remaining: rem,
                    total_eligible: elig,
                };
                *svc.fetch_progress.lock().unwrap() = step_progress.clone();
                svc.emit_fetch_progress(app_bg.as_ref(), &step_progress);
            }

            let was_cancelled = svc.fetch_cancel.load(Ordering::SeqCst);
            svc.fetch_running.store(false, Ordering::SeqCst);
            svc.fetch_cancel.store(false, Ordering::SeqCst);

            let (rem, elig) = svc
                .db
                .get_metadata_fetch_counts()
                .unwrap_or((0, total_eligible));
            let final_progress = MetadataFetchProgress {
                running: false,
                cancelled: was_cancelled,
                total,
                completed,
                succeeded,
                failed,
                current_code: None,
                current_title: None,
                unfetched_remaining: rem,
                total_eligible: elig,
            };
            *svc.fetch_progress.lock().unwrap() = final_progress.clone();
            svc.emit_fetch_progress(app_bg.as_ref(), &final_progress);
        });

        Ok(initial)
    }

    pub async fn batch_scrape_unscraped(&self) -> Result<BatchScrapeReport> {
        let targets = self.db.list_unscraped_dlsite_works()?;
        let settings = self.db.get_settings()?;
        let delay = Duration::from_millis(settings.scrape_delay_ms.max(200));

        let mut results = Vec::with_capacity(targets.len());
        let mut succeeded = 0usize;
        let mut failed = 0usize;

        for (idx, (work_id, code)) in targets.iter().enumerate() {
            if idx > 0 {
                tokio::time::sleep(delay).await;
            }
            let res = self.scrape_work_metadata(*work_id, Some(code.clone())).await?;
            if res.success {
                succeeded += 1;
            } else {
                failed += 1;
            }
            results.push(res);
        }

        Ok(BatchScrapeReport {
            total: targets.len(),
            succeeded,
            failed,
            results,
        })
    }

    fn read_file_record_bytes(&self, rec: &crate::db::FileStreamRecord) -> Result<Vec<u8>> {
        if let Some(dp) = &rec.disk_path {
            Ok(fs::read(dp)?)
        } else if let (Some(ap), Some(ip)) = (&rec.archive_path, &rec.inner_path) {
            read_archive_entry_bytes(Path::new(ap), ip)
        } else {
            Err(anyhow!("文件节点无法读取内容"))
        }
    }

    pub fn get_subtitle_cues(&self, file_id: i64) -> Result<ParsedSubtitle> {
        let rec = self.db.get_file_record(file_id)?;
        let bytes = self.read_file_record_bytes(&rec)?;
        Ok(parse_subtitle(file_id, &rec.name, &bytes))
    }

    pub fn parse_external_subtitle(&self, file_path: String) -> Result<ParsedSubtitle> {
        let p = Path::new(&file_path);
        let bytes = fs::read(p)?;
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("external.lrc");
        Ok(parse_subtitle(-1, name, &bytes))
    }

    pub fn read_text_file(&self, file_id: i64) -> Result<TextPreview> {
        let rec = self.db.get_file_record(file_id)?;
        let bytes = self.read_file_record_bytes(&rec)?;
        let capped = if bytes.len() > 2 * 1024 * 1024 {
            &bytes[..2 * 1024 * 1024]
        } else {
            &bytes
        };
        let (content, encoding) = decode_text_auto(capped);
        Ok(TextPreview {
            file_id,
            file_name: rec.name,
            encoding,
            content,
        })
    }

    pub fn save_media_progress(
        &self,
        work_id: i64,
        file_id: i64,
        position: f64,
        increment_play_count: bool,
    ) -> Result<()> {
        self.db
            .save_media_progress(work_id, file_id, position, increment_play_count)
    }

    pub fn list_collections(&self) -> Result<Vec<Collection>> {
        self.db.list_collections()
    }

    pub fn create_collection(
        &self,
        name: String,
        description: Option<String>,
        color: Option<String>,
    ) -> Result<Collection> {
        if name.trim().is_empty() {
            return Err(anyhow!("收藏夹名称不能为空"));
        }
        self.db.create_collection(&name, description, color)
    }

    pub fn delete_collection(&self, collection_id: i64) -> Result<()> {
        self.db.delete_collection(collection_id)
    }

    pub fn toggle_work_in_collection(
        &self,
        collection_id: i64,
        work_id: i64,
        in_collection: bool,
    ) -> Result<()> {
        self.db
            .toggle_work_in_collection(collection_id, work_id, in_collection)
    }

    pub fn list_cvs(&self) -> Result<Vec<FacetItem>> {
        self.db.list_cvs()
    }

    pub fn list_circles(&self) -> Result<Vec<FacetItem>> {
        self.db.list_circles()
    }

    pub fn list_tags(&self) -> Result<Vec<FacetItem>> {
        self.db.list_tags()
    }

    pub fn get_library_stats(&self) -> Result<LibraryStats> {
        self.db.get_library_stats()
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        self.db.get_settings()
    }

    pub fn save_settings(&self, settings: AppSettings) -> Result<AppSettings> {
        self.db.save_settings(&settings)?;
        Ok(settings)
    }

    pub fn clear_vfs_cache(&self) -> Result<u64> {
        let vfs_dir = self.cache_dir.join("vfs");
        let mut freed = 0u64;
        if vfs_dir.exists() {
            for entry in fs::read_dir(&vfs_dir)?.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        freed += meta.len();
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
        }
        Ok(freed)
    }

    pub fn record_work_launch(&self, work_id: i64) -> Result<String> {
        self.db.record_work_launch(work_id)?;
        let detail = self.get_work_detail(work_id)?;
        Ok(detail
            .launch_target
            .unwrap_or(detail.summary.source_path))
    }

    // --- DLsite Account, Purchases, Play & Downloads ---

    pub fn dlsite_account_status(&self, login_window_open: bool) -> Result<DlsiteAccountStatus> {
        let session = self.db.get_dlsite_session()?;
        let (purchase_count, last_synced_at) = self.db.count_dlsite_purchases_and_last_sync()?;
        Ok(DlsiteAccountStatus {
            logged_in: session.is_some(),
            customer_id: session.as_ref().and_then(|s| s.customer_id.clone()),
            logged_in_at: session.as_ref().map(|s| s.logged_in_at.clone()),
            purchase_count,
            last_synced_at,
            login_window_open,
        })
    }

    pub async fn dlsite_complete_login_from_cookies(
        &self,
        cookies: Vec<StoredCookie>,
    ) -> Result<Option<DlsiteAccountStatus>> {
        let settings = self.db.get_settings()?;
        match validate_and_finalize_session(cookies, &settings.proxy_mode, &settings.proxy_url)
            .await?
        {
            Some(session) => {
                self.db.save_dlsite_session(&session)?;
                self.play_cache.clear_all().await;
                Ok(Some(self.dlsite_account_status(false)?))
            }
            None => Ok(None),
        }
    }

    pub async fn dlsite_import_cookie_string(
        &self,
        cookie_header: String,
    ) -> Result<DlsiteAccountStatus> {
        let cookies = parse_cookie_header_string(&cookie_header);
        if cookies.is_empty() {
            return Err(anyhow!("未解析到有效的 Cookie 键值对，请复制完整的 Cookie 请求头。"));
        }
        match self.dlsite_complete_login_from_cookies(cookies).await? {
            Some(status) => Ok(status),
            None => Err(anyhow!("Cookie 校验未通过或已失效，请确认已登录 DLsite 且代理设置正确。")),
        }
    }

    pub async fn dlsite_logout(&self) -> Result<()> {
        self.db.clear_dlsite_session()?;
        self.play_cache.clear_all().await;
        Ok(())
    }

    pub async fn dlsite_sync_purchases(self: &Arc<Self>) -> Result<DlsiteSyncReport> {
        let session = self
            .db
            .get_dlsite_session()?
            .ok_or_else(|| anyhow!("请先登录 DLsite 账号。"))?;
        let settings = self.db.get_settings()?;
        let (total_sales, items) = fetch_purchased_works(
            &session,
            &settings.proxy_mode,
            &settings.proxy_url,
            &settings.dlsite_locale,
        )
        .await?;
        let synced_works = self.db.replace_dlsite_purchases(&items)?;
        let list = self.db.list_dlsite_purchases(&DlsitePurchaseQuery {
            limit: Some(1),
            ..Default::default()
        })?;
        let _ = self.start_metadata_fetch_queue(None, false);
        Ok(DlsiteSyncReport {
            total_sales,
            synced_works,
            matched_local: list.local_count as usize,
        })
    }

    pub fn dlsite_list_purchases(
        &self,
        query: DlsitePurchaseQuery,
    ) -> Result<DlsitePurchaseListResponse> {
        self.db.list_dlsite_purchases(&query)
    }

    pub async fn dlsite_get_play_files(
        &self,
        work_code: String,
    ) -> Result<DlsitePlayTreeResponse> {
        let code = work_code.trim().to_uppercase();
        let session = self
            .db
            .get_dlsite_session()?
            .ok_or_else(|| anyhow!("请先登录 DLsite 账号。"))?;
        let settings = self.db.get_settings()?;
        let mounted = self.db.list_mounted_subtitles(&code)?;
        fetch_play_tree(
            &self.play_cache,
            &code,
            &session,
            &settings.proxy_mode,
            &settings.proxy_url,
            &self.media_base_url,
            &self.media_token,
            &mounted,
        )
        .await
    }

    pub async fn dlsite_get_play_subtitle(
        &self,
        work_code: String,
        optimized_name: String,
        file_name: String,
        revision: Option<String>,
    ) -> Result<ParsedSubtitle> {
        let session = self
            .db
            .get_dlsite_session()?
            .ok_or_else(|| anyhow!("请先登录 DLsite 账号。"))?;
        let settings = self.db.get_settings()?;
        let bytes = self
            .play_cache
            .fetch_play_file_bytes(
                &work_code.trim().to_uppercase(),
                &optimized_name,
                revision.as_deref(),
                &session,
                &settings.proxy_mode,
                &settings.proxy_url,
            )
            .await?;
        Ok(parse_subtitle(-1, &file_name, &bytes))
    }

    pub async fn dlsite_read_play_text(
        &self,
        work_code: String,
        optimized_name: String,
        file_name: String,
        revision: Option<String>,
    ) -> Result<TextPreview> {
        let session = self
            .db
            .get_dlsite_session()?
            .ok_or_else(|| anyhow!("请先登录 DLsite 账号。"))?;
        let settings = self.db.get_settings()?;
        let bytes = self
            .play_cache
            .fetch_play_file_bytes(
                &work_code.trim().to_uppercase(),
                &optimized_name,
                revision.as_deref(),
                &session,
                &settings.proxy_mode,
                &settings.proxy_url,
            )
            .await?;
        let capped = if bytes.len() > 2 * 1024 * 1024 {
            &bytes[..2 * 1024 * 1024]
        } else {
            &bytes
        };
        let (content, encoding) = decode_text_auto(capped);
        Ok(TextPreview {
            file_id: -1,
            file_name,
            encoding,
            content,
        })
    }

    pub async fn dlsite_start_download(
        self: &Arc<Self>,
        work_code: String,
        target_dir: Option<String>,
        on_progress: Option<Arc<dyn Fn(&DownloadTaskState) + Send + Sync>>,
    ) -> Result<DownloadTaskState> {
        let code = work_code.trim().to_uppercase();
        if self.download_manager.is_active(&code).await {
            return Err(anyhow!("{} 已在下载队列中。", code));
        }

        let session = self
            .db
            .get_dlsite_session()?
            .ok_or_else(|| anyhow!("请先登录 DLsite 账号。"))?;
        let settings = self.db.get_settings()?;

        let resolved_dir = target_dir
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let d = settings.download_dir.trim();
                if d.is_empty() {
                    None
                } else {
                    Some(d.to_string())
                }
            })
            .or_else(|| {
                self.db
                    .list_library_roots()
                    .ok()
                    .and_then(|rs| rs.first().map(|r| r.path.clone()))
            })
            .ok_or_else(|| anyhow!("请先在「偏好设置」或当前页面选择下载目录。"))?;

        let target_path = PathBuf::from(&resolved_dir);
        fs::create_dir_all(&target_path)?;

        let title = self
            .db
            .get_dlsite_purchase(&code)?
            .map(|p| p.title)
            .unwrap_or_else(|| code.clone());

        let initial = DownloadTaskState {
            work_code: code.clone(),
            title,
            status: "queued".to_string(),
            target_dir: resolved_dir.clone(),
            current_file: None,
            part_index: 0,
            total_parts: 0,
            downloaded_bytes: 0,
            total_bytes: None,
            speed_bps: 0,
            saved_paths: Vec::new(),
            local_work_id: None,
            error: None,
        };
        let cancel_flag = self.download_manager.register_task(initial.clone()).await;
        if let Some(cb) = &on_progress {
            cb(&initial);
        }

        let svc = self.clone();
        let code_bg = code.clone();
        let target_bg = target_path.clone();
        let proxy_mode_bg = settings.proxy_mode.clone();
        let proxy_bg = settings.proxy_url.clone();
        let cb_bg = on_progress.clone();

        tokio::spawn(async move {
            let emit = |st: &DownloadTaskState| {
                if let Some(cb) = &cb_bg {
                    cb(st);
                }
            };

            match run_download_job(
                svc.download_manager.clone(),
                code_bg.clone(),
                session,
                proxy_mode_bg,
                proxy_bg,
                target_bg.clone(),
                cancel_flag.clone(),
                cb_bg.clone(),
            )
            .await
            {
                Ok(saved_paths) => {
                    if let Some(st) = svc
                        .download_manager
                        .update_task(&code_bg, |s| {
                            s.status = "scanning".to_string();
                            s.saved_paths = saved_paths.clone();
                            s.speed_bps = 0;
                        })
                        .await
                    {
                        emit(&st);
                    }

                    // Register target_dir as a library root and scan so the work appears immediately
                    let scan_svc = svc.clone();
                    let scan_dir = target_bg.to_string_lossy().to_string();
                    let scan_code = code_bg.clone();
                    let local_work_id = tokio::task::spawn_blocking(move || {
                        if let Ok(root) = scan_svc.add_library_root(scan_dir, None) {
                            let _ = scan_svc.scan_root(root.id);
                        }
                        scan_svc.db.find_local_work_id_by_code(&scan_code).ok().flatten()
                    })
                    .await
                    .ok()
                    .flatten();

                    if let Some(st) = svc
                        .download_manager
                        .update_task(&code_bg, |s| {
                            s.status = "completed".to_string();
                            s.local_work_id = local_work_id;
                            s.speed_bps = 0;
                        })
                        .await
                    {
                        emit(&st);
                    }
                    let _ = svc.start_metadata_fetch_queue(None, false);
                }
                Err(e) => {
                    let is_cancelled = e.to_string().contains("已取消");
                    if let Some(st) = svc
                        .download_manager
                        .update_task(&code_bg, |s| {
                            s.status = if is_cancelled {
                                "cancelled".to_string()
                            } else {
                                "failed".to_string()
                            };
                            s.error = if is_cancelled {
                                None
                            } else {
                                Some(e.to_string())
                            };
                            s.speed_bps = 0;
                        })
                        .await
                    {
                        emit(&st);
                    }
                }
            }
        });

        Ok(initial)
    }

    pub async fn dlsite_cancel_download(&self, work_code: String) -> Result<()> {
        self.download_manager.cancel_task(&work_code).await
    }

    pub async fn dlsite_list_downloads(&self) -> Vec<DownloadTaskState> {
        self.download_manager.list_tasks().await
    }

    // --- Persistent Subtitle Mounting ---

    pub fn mount_subtitle_for_track(
        &self,
        work_key: String,
        track_vpath: String,
        subtitle_path: String,
    ) -> Result<MountedSubtitle> {
        let p = Path::new(&subtitle_path);
        if !p.exists() || !p.is_file() {
            return Err(anyhow!("字幕文件不存在: {}", subtitle_path));
        }
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("subtitle.lrc")
            .to_string();
        let canonical = fs::canonicalize(p)
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .to_string();
        self.db
            .upsert_mounted_subtitle(&work_key, &track_vpath, &canonical, &name)
    }

    pub fn unmount_subtitle_for_track(&self, work_key: String, track_vpath: String) -> Result<()> {
        self.db.remove_mounted_subtitle(&work_key, &track_vpath)
    }

    pub fn list_mounted_subtitles(&self, work_key: String) -> Result<Vec<MountedSubtitle>> {
        self.db.list_mounted_subtitles(&work_key)
    }

    pub fn mount_subtitles_from_folder(
        &self,
        work_key: String,
        folder_path: String,
        tracks: Vec<TrackMatchInput>,
    ) -> Result<BatchMountSubtitleReport> {
        let dir = Path::new(&folder_path);
        if !dir.exists() || !dir.is_dir() {
            return Err(anyhow!("字幕目录不存在: {}", folder_path));
        }
        let mut sub_files: Vec<String> = Vec::new();
        for entry in WalkDir::new(dir).max_depth(4).into_iter().flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                    if matches!(ext.to_ascii_lowercase().as_str(), "lrc" | "vtt" | "srt" | "ass") {
                        sub_files.push(p.to_string_lossy().to_string());
                    }
                }
            }
        }
        sub_files.sort_by(|a, b| natord::compare_ignore_case(a, b));
        self.mount_subtitles_from_files(work_key, sub_files, tracks)
    }

    pub fn mount_subtitles_from_files(
        &self,
        work_key: String,
        file_paths: Vec<String>,
        tracks: Vec<TrackMatchInput>,
    ) -> Result<BatchMountSubtitleReport> {
        let total_subtitles_found = file_paths.len();
        let pairs = match_subtitles_to_tracks(&tracks, &file_paths);
        let mut mappings = Vec::with_capacity(pairs.len());
        for (track_vpath, sub_path) in pairs {
            if let Ok(m) = self.mount_subtitle_for_track(work_key.clone(), track_vpath, sub_path) {
                mappings.push(m);
            }
        }
        Ok(BatchMountSubtitleReport {
            matched: mappings.len(),
            total_subtitles_found,
            mappings,
        })
    }
}

fn extract_track_number(name: &str) -> Option<u32> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[^0-9])(?:track|tr|ep|no|第)?[_\-\s]*0*(\d{1,3})(?:\D|$)").unwrap()
    });
    re.captures(name)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u32>().ok())
        .filter(|&n| n > 0)
}

/// 3-pass smart matcher:
/// 1) Exact normalized stem match
/// 2) Normalized stem containment (min len 3)
/// 3) Unique track number match
pub fn match_subtitles_to_tracks(
    tracks: &[TrackMatchInput],
    sub_paths: &[String],
) -> Vec<(String, String)> {
    let sub_info: Vec<(usize, String, String, Option<u32>)> = sub_paths
        .iter()
        .enumerate()
        .map(|(idx, p)| {
            let fname = Path::new(p)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(p);
            (
                idx,
                p.clone(),
                normalize_stem_for_match(fname),
                extract_track_number(fname),
            )
        })
        .collect();

    let track_info: Vec<(usize, String, String, Option<u32>)> = tracks
        .iter()
        .enumerate()
        .map(|(idx, t)| {
            (
                idx,
                t.virtual_path.clone(),
                normalize_stem_for_match(&t.name),
                extract_track_number(&t.name),
            )
        })
        .collect();

    let mut matched_tracks: HashSet<usize> = HashSet::new();
    let mut matched_subs: HashSet<usize> = HashSet::new();
    let mut out: Vec<(String, String)> = Vec::new();

    // Pass 1: exact normalized stem
    for (ti, tvp, tstem, _) in &track_info {
        if tstem.is_empty() {
            continue;
        }
        if let Some((si, sp, _, _)) = sub_info
            .iter()
            .find(|(si, _, sstem, _)| !matched_subs.contains(si) && sstem == tstem)
        {
            matched_tracks.insert(*ti);
            matched_subs.insert(*si);
            out.push((tvp.clone(), sp.clone()));
        }
    }

    // Pass 2: containment (len >= 3)
    for (ti, tvp, tstem, _) in &track_info {
        if matched_tracks.contains(ti) || tstem.chars().count() < 3 {
            continue;
        }
        if let Some((si, sp, _, _)) = sub_info.iter().find(|(si, _, sstem, _)| {
            !matched_subs.contains(si)
                && sstem.chars().count() >= 3
                && (sstem.contains(tstem.as_str()) || tstem.contains(sstem.as_str()))
        }) {
            matched_tracks.insert(*ti);
            matched_subs.insert(*si);
            out.push((tvp.clone(), sp.clone()));
        }
    }

    // Pass 3: unique track number match
    for (ti, tvp, _, tnum) in &track_info {
        if matched_tracks.contains(ti) {
            continue;
        }
        let Some(num) = tnum else {
            continue;
        };
        let track_dups = track_info
            .iter()
            .filter(|(i, _, _, n)| !matched_tracks.contains(i) && *n == Some(*num))
            .count();
        if track_dups != 1 {
            continue;
        }
        let matching_subs: Vec<_> = sub_info
            .iter()
            .filter(|(si, _, _, n)| !matched_subs.contains(si) && *n == Some(*num))
            .collect();
        if matching_subs.len() == 1 {
            let (si, sp, _, _) = matching_subs[0];
            matched_tracks.insert(*ti);
            matched_subs.insert(*si);
            out.push((tvp.clone(), sp.clone()));
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smart_matches_subtitles_by_stem_and_number() {
        let tracks = vec![
            TrackMatchInput {
                virtual_path: "01_雨夜耳语.flac".to_string(),
                name: "01_雨夜耳语.flac".to_string(),
            },
            TrackMatchInput {
                virtual_path: "Track02_sleep.mp3".to_string(),
                name: "Track02_sleep.mp3".to_string(),
            },
            TrackMatchInput {
                virtual_path: "03_morning.wav".to_string(),
                name: "03_morning.wav".to_string(),
            },
        ];
        let subs = vec![
            "C:/subs/01_雨夜耳语.zh-cn.lrc".to_string(),
            "C:/subs/track02_sleep_cn.vtt".to_string(),
            "C:/subs/第03話.srt".to_string(),
        ];
        let matched = match_subtitles_to_tracks(&tracks, &subs);
        assert_eq!(matched.len(), 3);
        assert_eq!(matched[0].0, "01_雨夜耳语.flac");
        assert_eq!(matched[1].0, "Track02_sleep.mp3");
        assert_eq!(matched[2].0, "03_morning.wav");
    }
}
