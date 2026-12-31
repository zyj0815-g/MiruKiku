pub mod archive;
pub mod db;
pub mod dlsite;
pub mod dlsite_play;
pub mod media_server;
pub mod models;
pub mod scanner;
pub mod service;
pub mod subtitle;
pub mod win_integration;

use crate::db::Database;
use crate::dlsite_play::{
    is_allowed_dlsite_cookie_domain, should_skip_cookie_name, DlsitePlayCache,
};
use crate::media_server::spawn_embedded_media_server;
use crate::models::{
    AppSettings, BatchMountSubtitleReport, BatchScrapeReport, Collection, DlsiteAccountStatus,
    DlsitePlayTreeResponse, DlsitePurchaseListResponse, DlsitePurchaseQuery, DlsitePurchasedWork,
    DlsiteSyncReport, DownloadTaskState, FacetItem, GlobalHotkeySyncResult, LibraryRoot,
    LibraryStats, MediaServerInfo, MetadataFetchProgress, MountedSubtitle, ParsedSubtitle,
    ScanReport, ScrapeResult, StoredCookie, TaskbarPlaybackState, TextPreview, TrackMatchInput,
    WorkDetail, WorkListResponse, WorkMetadataPatch, WorkQuery,
};
use crate::service::AppService;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

type CmdResult<T> = std::result::Result<T, String>;

fn err_str<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

#[tauri::command]
fn get_media_server_info(svc: State<'_, Arc<AppService>>) -> CmdResult<MediaServerInfo> {
    Ok(svc.media_server_info())
}

#[tauri::command]
fn list_library_roots(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<LibraryRoot>> {
    svc.list_library_roots().map_err(err_str)
}

#[tauri::command]
fn add_library_root(
    svc: State<'_, Arc<AppService>>,
    path: String,
    name: Option<String>,
) -> CmdResult<LibraryRoot> {
    svc.add_library_root(path, name).map_err(err_str)
}

#[tauri::command]
fn remove_library_root(svc: State<'_, Arc<AppService>>, root_id: i64) -> CmdResult<()> {
    svc.remove_library_root(root_id).map_err(err_str)
}

#[tauri::command]
async fn scan_library_root(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    root_id: i64,
) -> CmdResult<ScanReport> {
    let svc_arc = svc.inner().clone();
    let report = tokio::task::spawn_blocking(move || svc_arc.scan_root(root_id))
        .await
        .map_err(err_str)?
        .map_err(err_str)?;
    let _ = svc.inner().start_metadata_fetch_queue(Some(app), false);
    Ok(report)
}

#[tauri::command]
async fn scan_all_libraries(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<Vec<ScanReport>> {
    let svc_arc = svc.inner().clone();
    let reports = tokio::task::spawn_blocking(move || svc_arc.scan_all_roots())
        .await
        .map_err(err_str)?
        .map_err(err_str)?;
    let _ = svc.inner().start_metadata_fetch_queue(Some(app), false);
    Ok(reports)
}

#[tauri::command]
fn list_works(svc: State<'_, Arc<AppService>>, query: WorkQuery) -> CmdResult<WorkListResponse> {
    svc.list_works(query).map_err(err_str)
}

#[tauri::command]
fn favorite_keys(svc: State<'_, Arc<AppService>>) -> CmdResult<std::collections::HashSet<String>> {
    svc.db.favorite_keys().map_err(err_str)
}

#[tauri::command]
fn set_favorites(svc: State<'_, Arc<AppService>>, keys: Vec<String>, favorite: bool) -> CmdResult<()> {
    svc.db.set_favorites(&keys, favorite).map_err(err_str)
}

#[tauri::command]
fn get_work_detail(svc: State<'_, Arc<AppService>>, work_id: i64) -> CmdResult<WorkDetail> {
    svc.get_work_detail(work_id).map_err(err_str)
}

#[tauri::command]
fn update_work_metadata(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    patch: WorkMetadataPatch,
) -> CmdResult<WorkDetail> {
    svc.update_work_metadata(work_id, patch).map_err(err_str)
}

#[tauri::command]
fn update_work_title(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    title: Option<String>,
) -> CmdResult<WorkDetail> {
    svc.update_work_title(work_id, title).map_err(err_str)
}

#[tauri::command]
fn update_dlsite_purchase_title(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
    title: Option<String>,
) -> CmdResult<DlsitePurchasedWork> {
    svc.update_dlsite_purchase_title(work_code, title)
        .map_err(err_str)
}

#[tauri::command]
async fn scrape_dlsite_purchase_metadata(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
) -> CmdResult<ScrapeResult> {
    svc.scrape_dlsite_purchase_metadata(work_code)
        .await
        .map_err(err_str)
}

#[tauri::command]
fn get_metadata_fetch_progress(
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<MetadataFetchProgress> {
    svc.get_metadata_fetch_progress().map_err(err_str)
}

#[tauri::command]
fn start_metadata_fetch_queue(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    force_manual: bool,
) -> CmdResult<MetadataFetchProgress> {
    svc.inner()
        .start_metadata_fetch_queue(Some(app), force_manual)
        .map_err(err_str)
}

#[tauri::command]
fn cancel_metadata_fetch_queue(
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<MetadataFetchProgress> {
    svc.cancel_metadata_fetch_queue().map_err(err_str)
}

#[tauri::command]
fn set_work_cover_from_file(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    image_path: String,
) -> CmdResult<WorkDetail> {
    svc.set_work_cover_from_file(work_id, image_path)
        .map_err(err_str)
}

#[tauri::command]
fn set_work_cover_from_entry(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    file_id: i64,
) -> CmdResult<WorkDetail> {
    svc.set_work_cover_from_entry(work_id, file_id)
        .map_err(err_str)
}

#[tauri::command]
fn delete_work(svc: State<'_, Arc<AppService>>, work_id: i64) -> CmdResult<()> {
    svc.delete_work(work_id).map_err(err_str)
}

#[tauri::command]
async fn scrape_work_metadata(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    override_code: Option<String>,
) -> CmdResult<ScrapeResult> {
    svc.scrape_work_metadata(work_id, override_code)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn batch_scrape_unscraped(
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<BatchScrapeReport> {
    svc.batch_scrape_unscraped().await.map_err(err_str)
}

#[tauri::command]
async fn get_subtitle_cues(
    svc: State<'_, Arc<AppService>>,
    file_id: i64,
) -> CmdResult<ParsedSubtitle> {
    let svc = svc.inner().clone();
    tokio::task::spawn_blocking(move || svc.get_subtitle_cues(file_id))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
async fn parse_external_subtitle(
    svc: State<'_, Arc<AppService>>,
    file_path: String,
) -> CmdResult<ParsedSubtitle> {
    let svc = svc.inner().clone();
    tokio::task::spawn_blocking(move || svc.parse_external_subtitle(file_path))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
async fn read_text_file(
    svc: State<'_, Arc<AppService>>,
    file_id: i64,
) -> CmdResult<TextPreview> {
    let svc = svc.inner().clone();
    tokio::task::spawn_blocking(move || svc.read_text_file(file_id))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
fn save_media_progress(
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    file_id: i64,
    position: f64,
    increment_play_count: bool,
) -> CmdResult<()> {
    svc.save_media_progress(work_id, file_id, position, increment_play_count)
        .map_err(err_str)
}

#[tauri::command]
fn list_collections(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<Collection>> {
    svc.list_collections().map_err(err_str)
}

#[tauri::command]
fn create_collection(
    svc: State<'_, Arc<AppService>>,
    name: String,
    description: Option<String>,
    color: Option<String>,
) -> CmdResult<Collection> {
    svc.create_collection(name, description, color)
        .map_err(err_str)
}

#[tauri::command]
fn delete_collection(svc: State<'_, Arc<AppService>>, collection_id: i64) -> CmdResult<()> {
    svc.delete_collection(collection_id).map_err(err_str)
}

#[tauri::command]
fn toggle_work_in_collection(
    svc: State<'_, Arc<AppService>>,
    collection_id: i64,
    work_id: i64,
    in_collection: bool,
) -> CmdResult<()> {
    svc.toggle_work_in_collection(collection_id, work_id, in_collection)
        .map_err(err_str)
}

#[tauri::command]
fn list_cvs(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<FacetItem>> {
    svc.list_cvs().map_err(err_str)
}

#[tauri::command]
fn list_circles(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<FacetItem>> {
    svc.list_circles().map_err(err_str)
}

#[tauri::command]
fn list_tags(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<FacetItem>> {
    svc.list_tags().map_err(err_str)
}

#[tauri::command]
fn get_library_stats(svc: State<'_, Arc<AppService>>) -> CmdResult<LibraryStats> {
    svc.get_library_stats().map_err(err_str)
}

#[tauri::command]
fn get_settings(svc: State<'_, Arc<AppService>>) -> CmdResult<AppSettings> {
    svc.get_settings().map_err(err_str)
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    settings: AppSettings,
) -> CmdResult<AppSettings> {
    let prev = svc.get_settings().map_err(err_str)?;
    let saved = svc.save_settings(settings).map_err(err_str)?;
    if prev.proxy_mode != saved.proxy_mode || prev.proxy_url.trim() != saved.proxy_url.trim() {
        for label in ["dlsite-login", "dlsite-play"] {
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.close();
            }
        }
    }
    if prev.global_hotkeys_enabled != saved.global_hotkeys_enabled
        || prev.global_hotkeys != saved.global_hotkeys
    {
        let _ = win_integration::sync_global_hotkeys(
            &app,
            saved.global_hotkeys_enabled,
            saved.global_hotkeys.clone(),
        );
    }
    Ok(saved)
}

#[tauri::command]
fn update_taskbar_playback(
    app: tauri::AppHandle,
    state: TaskbarPlaybackState,
) -> CmdResult<()> {
    win_integration::update_taskbar_playback(&app, state);
    Ok(())
}

#[tauri::command]
async fn sync_global_hotkeys(
    app: tauri::AppHandle,
    enabled: bool,
    hotkeys: HashMap<String, String>,
) -> CmdResult<GlobalHotkeySyncResult> {
    tokio::task::spawn_blocking(move || win_integration::sync_global_hotkeys(&app, enabled, hotkeys))
        .await
        .map_err(err_str)
}

#[tauri::command]
fn clear_vfs_cache(svc: State<'_, Arc<AppService>>) -> CmdResult<u64> {
    svc.clear_vfs_cache().map_err(err_str)
}

#[tauri::command]
fn reveal_in_file_manager(app: tauri::AppHandle, path: String) -> CmdResult<()> {
    app.opener().reveal_item_in_dir(path).map_err(err_str)
}

#[tauri::command]
fn launch_work(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    work_id: i64,
    target_path: Option<String>,
) -> CmdResult<String> {
    let fallback = svc.record_work_launch(work_id).map_err(err_str)?;
    let target = target_path.filter(|s| !s.trim().is_empty()).unwrap_or(fallback);
    app.opener()
        .open_path(target.clone(), None::<&str>)
        .map_err(err_str)?;
    Ok(target)
}

#[tauri::command]
fn open_external_url(app: tauri::AppHandle, url: String) -> CmdResult<()> {
    app.opener().open_url(url, None::<&str>).map_err(err_str)
}

// --- DLsite Account Login Window & Purchased Works Commands ---

fn is_login_return_url(url: &url::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    matches!(host.as_str(), "play.dlsite.com" | "www.dlsite.com")
        && !path.contains("/login")
        && !path.contains("two-factor")
        && !path.contains("skip_register")
        && !path.contains("/oauth")
        && !path.contains("/callback")
}

fn apply_webview_proxy<'a, R: tauri::Runtime>(
    builder: WebviewWindowBuilder<'a, R, tauri::AppHandle<R>>,
    data_root: &Path,
    settings: &AppSettings,
) -> CmdResult<WebviewWindowBuilder<'a, R, tauri::AppHandle<R>>> {
    match settings.proxy_mode.trim() {
        "direct" => {
            let dir = data_root.join("webview-dlsite-direct");
            std::fs::create_dir_all(&dir).map_err(err_str)?;
            Ok(builder.data_directory(dir).additional_browser_args(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --no-proxy-server",
            ))
        }
        "custom" => {
            let raw = settings.proxy_url.trim();
            if raw.is_empty() {
                return Err("已选择「自定义代理」，请先在设置中填写代理地址（http:// 或 socks5://）。".to_string());
            }
            let parsed: url::Url = raw
                .parse()
                .map_err(|e| format!("自定义代理地址无效: {}", e))?;
            if !matches!(parsed.scheme(), "http" | "https" | "socks5" | "socks5h") {
                return Err("自定义代理地址仅支持 http:// 或 socks5:// 协议。".to_string());
            }
            let mut hasher = Sha256::new();
            hasher.update(raw.as_bytes());
            let hash_hex = hex::encode(hasher.finalize());
            let dir = data_root.join(format!("webview-dlsite-custom-{}", &hash_hex[..12]));
            std::fs::create_dir_all(&dir).map_err(err_str)?;
            Ok(builder.data_directory(dir).proxy_url(parsed))
        }
        _ => {
            let dir = data_root.join("webview-dlsite-system");
            std::fs::create_dir_all(&dir).map_err(err_str)?;
            Ok(builder.data_directory(dir))
        }
    }
}

async fn extract_dlsite_cookies_from_window(
    app: tauri::AppHandle,
    label: &str,
) -> CmdResult<Vec<StoredCookie>> {
    let win = app
        .get_webview_window(label)
        .ok_or_else(|| "登录窗口未打开".to_string())?;
    let raw_cookies = tokio::task::spawn_blocking(move || win.cookies())
        .await
        .map_err(err_str)?
        .map_err(err_str)?;

    let mut out = Vec::new();
    for c in raw_cookies {
        let name = c.name().to_string();
        if should_skip_cookie_name(&name) {
            continue;
        }
        let domain = c
            .domain()
            .map(|d| d.to_string())
            .unwrap_or_else(|| ".dlsite.com".to_string());
        if !is_allowed_dlsite_cookie_domain(&domain) {
            continue;
        }
        out.push(StoredCookie {
            name,
            value: c.value().to_string(),
            domain,
            path: c.path().unwrap_or("/").to_string(),
            secure: c.secure().unwrap_or(true),
            http_only: c.http_only().unwrap_or(false),
        });
    }
    Ok(out)
}

#[tauri::command]
fn dlsite_account_status(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<DlsiteAccountStatus> {
    let open = app.get_webview_window("dlsite-login").is_some();
    svc.dlsite_account_status(open).map_err(err_str)
}

#[tauri::command]
async fn dlsite_open_login_window(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<DlsiteAccountStatus> {
    if let Some(existing) = app.get_webview_window("dlsite-login") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return svc.dlsite_account_status(true).map_err(err_str);
    }

    let app_handle = app.clone();
    let svc_arc = svc.inner().clone();
    let start_url: url::Url = "https://play.dlsite.com/login/"
        .parse()
        .expect("valid DLsite login URL");

    let checking = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let checking_load = checking.clone();

    let settings = svc.get_settings().map_err(err_str)?;
    let builder = WebviewWindowBuilder::new(&app, "dlsite-login", WebviewUrl::External(start_url))
        .title("登录 DLsite 账号 — MiruKiku")
        .inner_size(1024.0, 760.0)
        .min_inner_size(760.0, 560.0)
        .center()
        .resizable(true)
        .on_navigation(|url| matches!(url.scheme(), "https" | "http" | "about" | "data"))
        .on_new_window(|url, _features| {
            if matches!(url.scheme(), "https" | "http" | "about") {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        .on_page_load(move |_window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            if !is_login_return_url(payload.url()) {
                return;
            }
            if checking_load
                .compare_exchange(
                    false,
                    true,
                    std::sync::atomic::Ordering::SeqCst,
                    std::sync::atomic::Ordering::SeqCst,
                )
                .is_err()
            {
                return;
            }

            let app_bg = app_handle.clone();
            let svc_bg = svc_arc.clone();
            let flag_bg = checking_load.clone();
            tauri::async_runtime::spawn(async move {
                // Brief settle time so WebView2 flushes session cookies
                tokio::time::sleep(std::time::Duration::from_millis(600)).await;
                if let Ok(cookies) = extract_dlsite_cookies_from_window(app_bg.clone(), "dlsite-login").await {
                    if let Ok(Some(status)) = svc_bg.dlsite_complete_login_from_cookies(cookies).await {
                        let _ = app_bg.emit("dlsite:auth-updated", &status);
                        if let Some(win) = app_bg.get_webview_window("dlsite-login") {
                            let _ = win.close();
                        }
                    }
                }
                flag_bg.store(false, std::sync::atomic::Ordering::SeqCst);
            });
        });

    let builder = apply_webview_proxy(builder, &svc.data_dir, &settings)?;
    builder.build().map_err(err_str)?;

    svc.dlsite_account_status(true).map_err(err_str)
}

#[tauri::command]
async fn dlsite_check_login_window(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<DlsiteAccountStatus> {
    let cookies = extract_dlsite_cookies_from_window(app.clone(), "dlsite-login").await?;
    match svc
        .dlsite_complete_login_from_cookies(cookies)
        .await
        .map_err(err_str)?
    {
        Some(status) => {
            let _ = app.emit("dlsite:auth-updated", &status);
            if let Some(win) = app.get_webview_window("dlsite-login") {
                let _ = win.close();
            }
            Ok(status)
        }
        None => Err("尚未检测到有效的 DLsite 登录状态，请先在登录窗口完成登录。".to_string()),
    }
}

#[tauri::command]
async fn dlsite_import_cookie_string(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    cookie_header: String,
) -> CmdResult<DlsiteAccountStatus> {
    let status = svc
        .dlsite_import_cookie_string(cookie_header)
        .await
        .map_err(err_str)?;
    let _ = app.emit("dlsite:auth-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn dlsite_logout(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
) -> CmdResult<DlsiteAccountStatus> {
    svc.dlsite_logout().await.map_err(err_str)?;
    let status = svc.dlsite_account_status(false).map_err(err_str)?;
    let _ = app.emit("dlsite:auth-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn dlsite_open_play_window(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    work_code: String,
) -> CmdResult<()> {
    let code = work_code.trim().to_uppercase();
    let url: url::Url = format!("https://play.dlsite.com/work/{}", code)
        .parse()
        .map_err(err_str)?;

    if let Some(existing) = app.get_webview_window("dlsite-play") {
        let _ = existing.navigate(url);
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let settings = svc.get_settings().map_err(err_str)?;
    let builder = WebviewWindowBuilder::new(&app, "dlsite-play", WebviewUrl::External(url))
        .title(format!("DLsite Play — {}", code))
        .inner_size(1200.0, 820.0)
        .min_inner_size(800.0, 560.0)
        .center()
        .resizable(true);
    let builder = apply_webview_proxy(builder, &svc.data_dir, &settings)?;
    builder.build().map_err(err_str)?;
    Ok(())
}

#[tauri::command]
async fn dlsite_sync_purchases(svc: State<'_, Arc<AppService>>) -> CmdResult<DlsiteSyncReport> {
    svc.dlsite_sync_purchases().await.map_err(err_str)
}

#[tauri::command]
fn dlsite_list_purchases(
    svc: State<'_, Arc<AppService>>,
    query: DlsitePurchaseQuery,
) -> CmdResult<DlsitePurchaseListResponse> {
    svc.dlsite_list_purchases(query).map_err(err_str)
}

#[tauri::command]
async fn dlsite_get_play_files(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
) -> CmdResult<DlsitePlayTreeResponse> {
    svc.dlsite_get_play_files(work_code).await.map_err(err_str)
}

#[tauri::command]
async fn dlsite_get_play_subtitle(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
    optimized_name: String,
    file_name: String,
    revision: Option<String>,
) -> CmdResult<ParsedSubtitle> {
    svc.dlsite_get_play_subtitle(work_code, optimized_name, file_name, revision)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn dlsite_read_play_text(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
    optimized_name: String,
    file_name: String,
    revision: Option<String>,
) -> CmdResult<TextPreview> {
    svc.dlsite_read_play_text(work_code, optimized_name, file_name, revision)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn dlsite_start_download(
    app: tauri::AppHandle,
    svc: State<'_, Arc<AppService>>,
    work_code: String,
    target_dir: Option<String>,
) -> CmdResult<DownloadTaskState> {
    let app_cb = app.clone();
    let cb: Arc<dyn Fn(&DownloadTaskState) + Send + Sync> = Arc::new(move |st| {
        let _ = app_cb.emit("dlsite:download-progress", st);
    });
    svc.inner()
        .dlsite_start_download(work_code, target_dir, Some(cb))
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn dlsite_cancel_download(
    svc: State<'_, Arc<AppService>>,
    work_code: String,
) -> CmdResult<()> {
    svc.dlsite_cancel_download(work_code).await.map_err(err_str)
}

#[tauri::command]
async fn dlsite_list_downloads(svc: State<'_, Arc<AppService>>) -> CmdResult<Vec<DownloadTaskState>> {
    Ok(svc.dlsite_list_downloads().await)
}

#[tauri::command]
fn mount_subtitle_for_track(
    svc: State<'_, Arc<AppService>>,
    work_key: String,
    track_vpath: String,
    subtitle_path: String,
) -> CmdResult<MountedSubtitle> {
    svc.mount_subtitle_for_track(work_key, track_vpath, subtitle_path)
        .map_err(err_str)
}

#[tauri::command]
fn unmount_subtitle_for_track(
    svc: State<'_, Arc<AppService>>,
    work_key: String,
    track_vpath: String,
) -> CmdResult<()> {
    svc.unmount_subtitle_for_track(work_key, track_vpath)
        .map_err(err_str)
}

#[tauri::command]
fn list_mounted_subtitles(
    svc: State<'_, Arc<AppService>>,
    work_key: String,
) -> CmdResult<Vec<MountedSubtitle>> {
    svc.list_mounted_subtitles(work_key).map_err(err_str)
}

#[tauri::command]
async fn mount_subtitles_from_folder(
    svc: State<'_, Arc<AppService>>,
    work_key: String,
    folder_path: String,
    tracks: Vec<TrackMatchInput>,
) -> CmdResult<BatchMountSubtitleReport> {
    let svc = svc.inner().clone();
    tokio::task::spawn_blocking(move || {
        svc.mount_subtitles_from_folder(work_key, folder_path, tracks)
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)
}

#[tauri::command]
async fn mount_subtitles_from_files(
    svc: State<'_, Arc<AppService>>,
    work_key: String,
    file_paths: Vec<String>,
    tracks: Vec<TrackMatchInput>,
) -> CmdResult<BatchMountSubtitleReport> {
    let svc = svc.inner().clone();
    tokio::task::spawn_blocking(move || {
        svc.mount_subtitles_from_files(work_key, file_paths, tracks)
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "mirukiku=info".into()),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let cache_dir = app.path().app_cache_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            std::fs::create_dir_all(&cache_dir)?;

            let db_path = data_dir.join("mirukiku.db");
            let db = Arc::new(Database::open(&db_path)?);
            let token = AppService::generate_token();

            let db_for_srv = db.clone();
            let cache_for_srv = cache_dir.clone();
            let token_for_srv = token.clone();
            let play_cache = Arc::new(DlsitePlayCache::new());
            let play_cache_for_srv = play_cache.clone();
            let base_url = tauri::async_runtime::block_on(async move {
                spawn_embedded_media_server(
                    db_for_srv,
                    cache_for_srv,
                    token_for_srv,
                    play_cache_for_srv,
                )
                .await
            })?;

            let service = Arc::new(AppService::with_db(
                db,
                data_dir,
                cache_dir,
                base_url,
                token,
                play_cache,
            )?);
            service.set_app_handle(app.handle().clone());
            let service_for_init = service.clone();
            let service_for_fetch = service.clone();
            app.manage(service);
            win_integration::init_main_window(app.handle());
            if let Ok(settings) = service_for_init.get_settings() {
                if settings.global_hotkeys_enabled {
                    let app_hk = app.handle().clone();
                    let hotkeys = settings.global_hotkeys.clone();
                    std::thread::spawn(move || {
                        let _ = win_integration::sync_global_hotkeys(&app_hk, true, hotkeys);
                    });
                }
            }
            let app_fetch = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                let _ = service_for_fetch.start_metadata_fetch_queue(Some(app_fetch), false);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_media_server_info,
            list_library_roots,
            add_library_root,
            remove_library_root,
            scan_library_root,
            scan_all_libraries,
            list_works,
            favorite_keys,
            set_favorites,
            get_work_detail,
            update_work_metadata,
            update_work_title,
            update_dlsite_purchase_title,
            set_work_cover_from_file,
            set_work_cover_from_entry,
            delete_work,
            scrape_work_metadata,
            scrape_dlsite_purchase_metadata,
            batch_scrape_unscraped,
            get_metadata_fetch_progress,
            start_metadata_fetch_queue,
            cancel_metadata_fetch_queue,
            get_subtitle_cues,
            parse_external_subtitle,
            read_text_file,
            save_media_progress,
            list_collections,
            create_collection,
            delete_collection,
            toggle_work_in_collection,
            list_cvs,
            list_circles,
            list_tags,
            get_library_stats,
            get_settings,
            save_settings,
            update_taskbar_playback,
            sync_global_hotkeys,
            clear_vfs_cache,
            reveal_in_file_manager,
            launch_work,
            open_external_url,
            dlsite_account_status,
            dlsite_open_login_window,
            dlsite_check_login_window,
            dlsite_import_cookie_string,
            dlsite_logout,
            dlsite_open_play_window,
            dlsite_sync_purchases,
            dlsite_list_purchases,
            dlsite_get_play_files,
            dlsite_get_play_subtitle,
            dlsite_read_play_text,
            dlsite_start_download,
            dlsite_cancel_download,
            dlsite_list_downloads,
            mount_subtitle_for_track,
            unmount_subtitle_for_track,
            list_mounted_subtitles,
            mount_subtitles_from_folder,
            mount_subtitles_from_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MiruKiku Tauri application");
}
