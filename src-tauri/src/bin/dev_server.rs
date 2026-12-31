use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use mirukiku_lib::db::Database;
use mirukiku_lib::dlsite_play::DlsitePlayCache;
use mirukiku_lib::media_server::{media_router, MediaServerState};
use mirukiku_lib::models::{
    AppSettings, DlsitePurchaseQuery, TrackMatchInput, WorkMetadataPatch, WorkQuery,
};
use mirukiku_lib::service::AppService;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};

fn ok_json<T: serde::Serialize>(val: T) -> Response {
    (StatusCode::OK, Json(val)).into_response()
}

fn err_json<E: std::fmt::Display>(e: E) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response()
}

async fn dispatch_cmd(
    State(svc): State<Arc<AppService>>,
    AxumPath(cmd): AxumPath<String>,
    Json(payload): Json<Value>,
) -> Response {
    match cmd.as_str() {
        "get_media_server_info" => ok_json(svc.media_server_info()),
        "list_library_roots" => match svc.list_library_roots() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "add_library_root" => {
            let path = payload["path"].as_str().unwrap_or_default().to_string();
            let name = payload["name"].as_str().map(|s| s.to_string());
            match svc.add_library_root(path, name) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "remove_library_root" => {
            let root_id = payload["rootId"].as_i64().unwrap_or(0);
            match svc.remove_library_root(root_id) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "scan_library_root" => {
            let root_id = payload["rootId"].as_i64().unwrap_or(0);
            let s = svc.clone();
            match tokio::task::spawn_blocking(move || s.scan_root(root_id)).await {
                Ok(Ok(v)) => {
                    let _ = svc.start_metadata_fetch_queue(None, false);
                    ok_json(v)
                }
                Ok(Err(e)) => err_json(e),
                Err(e) => err_json(e),
            }
        }
        "scan_all_libraries" => {
            let s = svc.clone();
            match tokio::task::spawn_blocking(move || s.scan_all_roots()).await {
                Ok(Ok(v)) => {
                    let _ = svc.start_metadata_fetch_queue(None, false);
                    ok_json(v)
                }
                Ok(Err(e)) => err_json(e),
                Err(e) => err_json(e),
            }
        }
        "list_works" => {
            let query: WorkQuery =
                serde_json::from_value(payload["query"].clone()).unwrap_or_default();
            match svc.list_works(query) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "favorite_keys" => match svc.db.favorite_keys() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "set_favorites" => {
            let (Ok(keys), Some(favorite)) = (
                serde_json::from_value::<Vec<String>>(payload["keys"].clone()),
                payload["favorite"].as_bool(),
            ) else {
                return err_json("Invalid favorite request");
            };
            match svc.db.set_favorites(&keys, favorite) {
                Ok(()) => ok_json(()),
                Err(e) => err_json(e),
            }
        }
        "get_work_detail" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            match svc.get_work_detail(work_id) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "update_work_metadata" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let patch: WorkMetadataPatch =
                serde_json::from_value(payload["patch"].clone()).unwrap_or_default();
            match svc.update_work_metadata(work_id, patch) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "update_work_title" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let title = payload["title"].as_str().map(|s| s.to_string());
            match svc.update_work_title(work_id, title) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "update_dlsite_purchase_title" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            let title = payload["title"].as_str().map(|s| s.to_string());
            match svc.update_dlsite_purchase_title(work_code, title) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "scrape_dlsite_purchase_metadata" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            match svc.scrape_dlsite_purchase_metadata(work_code).await {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "get_metadata_fetch_progress" => match svc.get_metadata_fetch_progress() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "start_metadata_fetch_queue" => {
            let force_manual = payload["forceManual"].as_bool().unwrap_or(false);
            match svc.start_metadata_fetch_queue(None, force_manual) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "cancel_metadata_fetch_queue" => match svc.cancel_metadata_fetch_queue() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "set_work_cover_from_file" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let image_path = payload["imagePath"].as_str().unwrap_or_default().to_string();
            match svc.set_work_cover_from_file(work_id, image_path) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "set_work_cover_from_entry" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let file_id = payload["fileId"].as_i64().unwrap_or(0);
            match svc.set_work_cover_from_entry(work_id, file_id) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "delete_work" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            match svc.delete_work(work_id) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "scrape_work_metadata" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let override_code = payload["overrideCode"].as_str().map(|s| s.to_string());
            match svc.scrape_work_metadata(work_id, override_code).await {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "batch_scrape_unscraped" => match svc.batch_scrape_unscraped().await {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "get_subtitle_cues" => {
            let file_id = payload["fileId"].as_i64().unwrap_or(0);
            let s = svc.clone();
            match tokio::task::spawn_blocking(move || s.get_subtitle_cues(file_id)).await {
                Ok(Ok(v)) => ok_json(v),
                Ok(Err(e)) => err_json(e),
                Err(e) => err_json(e),
            }
        }
        "parse_external_subtitle" => {
            let file_path = payload["filePath"].as_str().unwrap_or_default().to_string();
            let s = svc.clone();
            match tokio::task::spawn_blocking(move || s.parse_external_subtitle(file_path)).await {
                Ok(Ok(v)) => ok_json(v),
                Ok(Err(e)) => err_json(e),
                Err(e) => err_json(e),
            }
        }
        "read_text_file" => {
            let file_id = payload["fileId"].as_i64().unwrap_or(0);
            let s = svc.clone();
            match tokio::task::spawn_blocking(move || s.read_text_file(file_id)).await {
                Ok(Ok(v)) => ok_json(v),
                Ok(Err(e)) => err_json(e),
                Err(e) => err_json(e),
            }
        }
        "save_media_progress" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let file_id = payload["fileId"].as_i64().unwrap_or(0);
            let position = payload["position"].as_f64().unwrap_or(0.0);
            let inc = payload["incrementPlayCount"].as_bool().unwrap_or(false);
            match svc.save_media_progress(work_id, file_id, position, inc) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "list_collections" => match svc.list_collections() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "create_collection" => {
            let name = payload["name"].as_str().unwrap_or_default().to_string();
            let description = payload["description"].as_str().map(|s| s.to_string());
            let color = payload["color"].as_str().map(|s| s.to_string());
            match svc.create_collection(name, description, color) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "delete_collection" => {
            let collection_id = payload["collectionId"].as_i64().unwrap_or(0);
            match svc.delete_collection(collection_id) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "toggle_work_in_collection" => {
            let collection_id = payload["collectionId"].as_i64().unwrap_or(0);
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            let in_collection = payload["inCollection"].as_bool().unwrap_or(true);
            match svc.toggle_work_in_collection(collection_id, work_id, in_collection) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "list_cvs" => match svc.list_cvs() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "list_circles" => match svc.list_circles() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "list_tags" => match svc.list_tags() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "get_library_stats" => match svc.get_library_stats() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "get_settings" => match svc.get_settings() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "save_settings" => {
            let settings: AppSettings =
                serde_json::from_value(payload["settings"].clone()).unwrap_or_default();
            match svc.save_settings(settings) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "clear_vfs_cache" => match svc.clear_vfs_cache() {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "reveal_in_file_manager" => ok_json(json!({ "ok": true, "mode": "dev-bridge" })),
        "launch_work" => {
            let work_id = payload["workId"].as_i64().unwrap_or(0);
            match svc.record_work_launch(work_id) {
                Ok(target) => ok_json(target),
                Err(e) => err_json(e),
            }
        }
        "open_external_url" => ok_json(json!({ "ok": true })),
        "dlsite_account_status" => match svc.dlsite_account_status(false) {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "dlsite_import_cookie_string" => {
            let cookie_header = payload["cookieHeader"].as_str().unwrap_or_default().to_string();
            match svc.dlsite_import_cookie_string(cookie_header).await {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_logout" => match svc.dlsite_logout().await {
            Ok(()) => ok_json(json!({ "ok": true })),
            Err(e) => err_json(e),
        },
        "dlsite_sync_purchases" => match svc.dlsite_sync_purchases().await {
            Ok(v) => ok_json(v),
            Err(e) => err_json(e),
        },
        "dlsite_list_purchases" => {
            let query: DlsitePurchaseQuery =
                serde_json::from_value(payload["query"].clone()).unwrap_or_default();
            match svc.dlsite_list_purchases(query) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_get_play_files" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            match svc.dlsite_get_play_files(work_code).await {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_get_play_subtitle" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            let optimized_name = payload["optimizedName"].as_str().unwrap_or_default().to_string();
            let file_name = payload["fileName"].as_str().unwrap_or_default().to_string();
            let revision = payload["revision"].as_str().map(str::to_string);
            match svc
                .dlsite_get_play_subtitle(work_code, optimized_name, file_name, revision)
                .await
            {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_read_play_text" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            let optimized_name = payload["optimizedName"].as_str().unwrap_or_default().to_string();
            let file_name = payload["fileName"].as_str().unwrap_or_default().to_string();
            let revision = payload["revision"].as_str().map(str::to_string);
            match svc
                .dlsite_read_play_text(work_code, optimized_name, file_name, revision)
                .await
            {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_start_download" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            let target_dir = payload["targetDir"].as_str().map(str::to_string);
            match svc.dlsite_start_download(work_code, target_dir, None).await {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "dlsite_cancel_download" => {
            let work_code = payload["workCode"].as_str().unwrap_or_default().to_string();
            match svc.dlsite_cancel_download(work_code).await {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "dlsite_list_downloads" => ok_json(svc.dlsite_list_downloads().await),
        "mount_subtitle_for_track" => {
            let work_key = payload["workKey"].as_str().unwrap_or_default().to_string();
            let track_vpath = payload["trackVpath"].as_str().unwrap_or_default().to_string();
            let subtitle_path = payload["subtitlePath"].as_str().unwrap_or_default().to_string();
            match svc.mount_subtitle_for_track(work_key, track_vpath, subtitle_path) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "unmount_subtitle_for_track" => {
            let work_key = payload["workKey"].as_str().unwrap_or_default().to_string();
            let track_vpath = payload["trackVpath"].as_str().unwrap_or_default().to_string();
            match svc.unmount_subtitle_for_track(work_key, track_vpath) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => err_json(e),
            }
        }
        "list_mounted_subtitles" => {
            let work_key = payload["workKey"].as_str().unwrap_or_default().to_string();
            match svc.list_mounted_subtitles(work_key) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "mount_subtitles_from_folder" => {
            let work_key = payload["workKey"].as_str().unwrap_or_default().to_string();
            let folder_path = payload["folderPath"].as_str().unwrap_or_default().to_string();
            let tracks: Vec<TrackMatchInput> =
                serde_json::from_value(payload["tracks"].clone()).unwrap_or_default();
            match svc.mount_subtitles_from_folder(work_key, folder_path, tracks) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        "mount_subtitles_from_files" => {
            let work_key = payload["workKey"].as_str().unwrap_or_default().to_string();
            let file_paths: Vec<String> =
                serde_json::from_value(payload["filePaths"].clone()).unwrap_or_default();
            let tracks: Vec<TrackMatchInput> =
                serde_json::from_value(payload["tracks"].clone()).unwrap_or_default();
            match svc.mount_subtitles_from_files(work_key, file_paths, tracks) {
                Ok(v) => ok_json(v),
                Err(e) => err_json(e),
            }
        }
        _ => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("Unknown command: {}", cmd) })),
        )
            .into_response(),
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter("mirukiku=info")
        .init();

    let port: u16 = std::env::var("MIRUKIKU_DEV_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1425);

    let data_dir = std::env::var("MIRUKIKU_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            dirs::data_local_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("mirukiku-dev")
        });
    let cache_dir = data_dir.join("cache");
    std::fs::create_dir_all(&data_dir)?;
    std::fs::create_dir_all(&cache_dir)?;

    let db = Arc::new(Database::open(&data_dir.join("mirukiku.db"))?);
    let token = AppService::generate_token();
    let media_base = String::new();
    let play_cache = Arc::new(DlsitePlayCache::new());

    let service = Arc::new(AppService::with_db(
        db.clone(),
        data_dir.clone(),
        cache_dir.clone(),
        media_base,
        token.clone(),
        play_cache.clone(),
    )?);

    let media_state = MediaServerState {
        db,
        cache_dir,
        token,
        play_cache,
    };

    let api_router = Router::new()
        .route("/api/cmd/{cmd}", post(dispatch_cmd))
        .with_state(service)
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        );

    let dist_dir = std::env::var("MIRUKIKU_DIST_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("dist"));
    let static_service = tower_http::services::ServeDir::new(&dist_dir)
        .fallback(tower_http::services::ServeFile::new(dist_dir.join("index.html")));

    let app = media_router(media_state)
        .merge(api_router)
        .fallback_service(static_service);
    let addr = format!("127.0.0.1:{}", port);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    println!(
        "MiruKiku Rust Dev Server listening on http://{} (data: {}, dist: {})",
        addr,
        data_dir.display(),
        dist_dir.display()
    );
    axum::serve(listener, app).await?;
    Ok(())
}
