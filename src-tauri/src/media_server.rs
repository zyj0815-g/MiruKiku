use crate::archive::{
    read_stream_range, resolve_archive_stream_source, stream_source_len, StreamSource,
};
use crate::db::Database;
use crate::dlsite_play::{build_authed_client, DlsitePlayCache};
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::stream;
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
pub struct MediaServerState {
    pub db: Arc<Database>,
    pub cache_dir: PathBuf,
    pub token: String,
    pub play_cache: Arc<DlsitePlayCache>,
}

#[derive(Deserialize)]
pub struct TokenQuery {
    pub token: Option<String>,
}

#[derive(Deserialize)]
pub struct PlayMediaQuery {
    pub token: Option<String>,
    pub v: Option<String>,
    pub name: Option<String>,
}

fn check_token(headers: &HeaderMap, query: &TokenQuery, expected: &str) -> bool {
    if let Some(t) = &query.token {
        if t == expected {
            return true;
        }
    }
    if let Some(h) = headers.get("x-mirukiku-token").and_then(|v| v.to_str().ok()) {
        if h == expected {
            return true;
        }
    }
    false
}

fn guess_mime_type(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.ends_with(".flac") {
        return "audio/flac".to_string();
    }
    if lower.ends_with(".wav") {
        return "audio/wav".to_string();
    }
    if lower.ends_with(".mp3") {
        return "audio/mpeg".to_string();
    }
    if lower.ends_with(".m4a") || lower.ends_with(".aac") {
        return "audio/mp4".to_string();
    }
    if lower.ends_with(".ogg") {
        return "audio/ogg".to_string();
    }
    if lower.ends_with(".opus") {
        return "audio/opus".to_string();
    }
    if lower.ends_with(".pdf") {
        return "application/pdf".to_string();
    }
    if lower.ends_with(".webp") {
        return "image/webp".to_string();
    }
    if lower.ends_with(".avif") {
        return "image/avif".to_string();
    }
    mime_guess::from_path(name)
        .first_or_octet_stream()
        .essence_str()
        .to_string()
}

/// Parse single HTTP Range header (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`).
fn parse_range_header(header_val: &str, total_len: u64) -> Option<(u64, u64)> {
    let raw = header_val.trim().strip_prefix("bytes=")?;
    let first = raw.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;

    if total_len == 0 {
        return None;
    }

    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }

    let start: u64 = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }

    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total_len - 1)
    };

    if start > end {
        return None;
    }
    Some((start, end))
}

async fn serve_stream_source(
    source: StreamSource,
    mime: String,
    headers: HeaderMap,
    cache_control: &'static str,
) -> Response {
    let total_len = match stream_source_len(&source) {
        Ok(l) => l,
        Err(e) => {
            return (StatusCode::NOT_FOUND, format!("Source unavailable: {}", e)).into_response();
        }
    };

    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if let Some(rh) = range_header {
        let Some((start, mut end)) = parse_range_header(&rh, total_len) else {
            let mut resp = Response::new(Body::empty());
            *resp.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            resp.headers_mut().insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes */{}", total_len)).unwrap(),
            );
            return resp;
        };

        // Cap individual range chunks to 4MB so streaming large FLAC/WAV seeks smoothly and uses low RAM
        const MAX_CHUNK: u64 = 4 * 1024 * 1024;
        if end - start + 1 > MAX_CHUNK {
            end = start + MAX_CHUNK - 1;
        }
        let chunk_len = end - start + 1;

        let read_res =
            tokio::task::spawn_blocking(move || read_stream_range(&source, start, chunk_len)).await;

        match read_res {
            Ok(Ok(bytes)) => {
                let mut resp = Response::new(Body::from(bytes));
                *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
                let h = resp.headers_mut();
                h.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap());
                h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
                h.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_str(&chunk_len.to_string()).unwrap(),
                );
                h.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes {}-{}/{}", start, end, total_len))
                        .unwrap(),
                );
                h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_control));
                resp
            }
            _ => (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read media range").into_response(),
        }
    } else {
        // Full file response (or initial non-range fetch for images/covers/PDFs)
        let read_res =
            tokio::task::spawn_blocking(move || read_stream_range(&source, 0, total_len)).await;
        match read_res {
            Ok(Ok(bytes)) => {
                let mut resp = Response::new(Body::from(bytes));
                *resp.status_mut() = StatusCode::OK;
                let h = resp.headers_mut();
                h.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).unwrap());
                h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
                h.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_str(&total_len.to_string()).unwrap(),
                );
                h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_control));
                resp
            }
            _ => (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read media file").into_response(),
        }
    }
}

async fn handle_cover(
    State(state): State<MediaServerState>,
    AxumPath(work_id): AxumPath<i64>,
    Query(query): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !check_token(&headers, &query, &state.token) {
        return (StatusCode::UNAUTHORIZED, "Invalid media token").into_response();
    }
    let cover_path = match state.db.get_work_cover_path(work_id) {
        Ok(Some(p)) => PathBuf::from(p),
        _ => return (StatusCode::NOT_FOUND, "Cover not found").into_response(),
    };
    let mime = guess_mime_type(&cover_path.to_string_lossy());
    serve_stream_source(
        StreamSource::FilePath(cover_path),
        mime,
        headers,
        "public, max-age=86400",
    )
    .await
}

async fn handle_sample(
    State(state): State<MediaServerState>,
    AxumPath((work_id, index)): AxumPath<(i64, usize)>,
    Query(query): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !check_token(&headers, &query, &state.token) {
        return (StatusCode::UNAUTHORIZED, "Invalid media token").into_response();
    }
    let sample_path = match state.db.get_work_sample_path(work_id, index) {
        Ok(Some(p)) => PathBuf::from(p),
        _ => return (StatusCode::NOT_FOUND, "Sample not found").into_response(),
    };
    let mime = guess_mime_type(&sample_path.to_string_lossy());
    serve_stream_source(
        StreamSource::FilePath(sample_path),
        mime,
        headers,
        "public, max-age=86400",
    )
    .await
}

async fn handle_media_file(
    State(state): State<MediaServerState>,
    AxumPath(file_id): AxumPath<i64>,
    Query(query): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if !check_token(&headers, &query, &state.token) {
        return (StatusCode::UNAUTHORIZED, "Invalid media token").into_response();
    }
    let rec = match state.db.get_file_record(file_id) {
        Ok(r) => r,
        Err(_) => return (StatusCode::NOT_FOUND, "Media file not found").into_response(),
    };
    let mime = guess_mime_type(&rec.name);

    let source = if let Some(dp) = rec.disk_path {
        StreamSource::FilePath(PathBuf::from(dp))
    } else if let (Some(ap), Some(ip)) = (rec.archive_path, rec.inner_path) {
        let cache_dir = state.cache_dir.clone();
        let max_mb = state
            .db
            .get_settings()
            .map(|s| s.cache_max_mb)
            .unwrap_or(512);
        let max_bytes = max_mb * 1024 * 1024;
        let res = tokio::task::spawn_blocking(move || {
            resolve_archive_stream_source(
                std::path::Path::new(&ap),
                &ip,
                &cache_dir,
                max_bytes,
            )
        })
        .await;
        match res {
            Ok(Ok(src)) => src,
            Ok(Err(e)) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Archive stream error: {}", e),
                )
                    .into_response()
            }
            Err(e) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Task join error: {}", e),
                )
                    .into_response()
            }
        }
    } else {
        return (StatusCode::BAD_REQUEST, "Directory entry is not streamable").into_response();
    };

    serve_stream_source(source, mime, headers, "private, max-age=3600").await
}

async fn handle_play_media(
    State(state): State<MediaServerState>,
    AxumPath((work_code, optimized_path)): AxumPath<(String, String)>,
    Query(query): Query<PlayMediaQuery>,
    headers: HeaderMap,
) -> Response {
    let tok_q = TokenQuery {
        token: query.token.clone(),
    };
    if !check_token(&headers, &tok_q, &state.token) {
        return (StatusCode::UNAUTHORIZED, "Invalid media token").into_response();
    }

    let session = match state.db.get_dlsite_session() {
        Ok(Some(s)) => s,
        _ => return (StatusCode::UNAUTHORIZED, "DLsite session not logged in").into_response(),
    };
    let (proxy_mode, proxy_url) = state
        .db
        .get_settings()
        .map(|s| (s.proxy_mode, s.proxy_url))
        .unwrap_or_else(|_| ("system".to_string(), String::new()));

    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let mut upstream_resp = None;
    let mut last_status = StatusCode::BAD_GATEWAY;
    let mut last_err = String::new();

    for attempt in 0..2 {
        let play_token = match state
            .play_cache
            .get_or_refresh_token(&work_code, &session, &proxy_mode, &proxy_url, attempt == 1)
            .await
        {
            Ok(t) => t,
            Err(e) => {
                last_err = e.to_string();
                break;
            }
        };

        let client = match build_authed_client(
            play_token.jar.clone(),
            &proxy_mode,
            &proxy_url,
            true,
            None,
        ) {
            Ok(c) => c,
            Err(e) => {
                last_err = e.to_string();
                break;
            }
        };

        let url = format!(
            "{}optimized/{}",
            play_token.base_url,
            optimized_path.trim_start_matches('/')
        );
        let mut req = client.get(&url).header("Referer", "https://play.dlsite.com/");
        if let Some(ref rev) = query.v.as_deref().filter(|s| !s.is_empty()) {
            req = req.query(&[("v", *rev)]);
        }
        if let Some(ref rh) = range_header {
            req = req.header(header::RANGE, rh);
        }

        match req.send().await {
            Ok(r) => {
                let st = r.status();
                if st == StatusCode::FORBIDDEN && attempt == 0 {
                    state.play_cache.invalidate_work(&work_code).await;
                    continue;
                }
                last_status = st;
                upstream_resp = Some(r);
                break;
            }
            Err(e) => {
                last_err = e.to_string();
                break;
            }
        }
    }

    let Some(resp) = upstream_resp else {
        return (
            last_status,
            format!("DLsite Play stream failed: {}", last_err),
        )
            .into_response();
    };

    let status = resp.status();
    let up_headers = resp.headers().clone();

    let upstream_ct = up_headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let content_type = if let Some(ref ct) = upstream_ct {
        if ct.starts_with("application/octet-stream") {
            query
                .name
                .as_deref()
                .map(guess_mime_type)
                .unwrap_or_else(|| ct.clone())
        } else {
            ct.clone()
        }
    } else {
        query
            .name
            .as_deref()
            .map(guess_mime_type)
            .unwrap_or_else(|| guess_mime_type(&optimized_path))
    };

    let body_stream = stream::unfold(resp, |mut r| async move {
        match r.chunk().await {
            Ok(Some(chunk)) => Some((Ok::<_, std::io::Error>(chunk), r)),
            Ok(None) => None,
            Err(e) => Some((
                Err(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    e.to_string(),
                )),
                r,
            )),
        }
    });

    let mut out = Response::new(Body::from_stream(body_stream));
    *out.status_mut() = status;
    let h = out.headers_mut();
    if let Ok(hv) = HeaderValue::from_str(&content_type) {
        h.insert(header::CONTENT_TYPE, hv);
    }
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Some(cl) = up_headers.get(header::CONTENT_LENGTH) {
        h.insert(header::CONTENT_LENGTH, cl.clone());
    }
    if let Some(cr) = up_headers.get(header::CONTENT_RANGE) {
        h.insert(header::CONTENT_RANGE, cr.clone());
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=1800"));
    out
}

pub fn media_router(state: MediaServerState) -> Router {
    Router::new()
        .route("/media/cover/{work_id}", get(handle_cover))
        .route("/media/sample/{work_id}/{index}", get(handle_sample))
        .route("/media/file/{file_id}", get(handle_media_file))
        .route(
            "/media/play/{work_code}/{*optimized_path}",
            get(handle_play_media),
        )
        .with_state(state)
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        )
}

/// Start the embedded loopback media streaming server on an ephemeral port (`127.0.0.1:0`).
pub async fn spawn_embedded_media_server(
    db: Arc<Database>,
    cache_dir: PathBuf,
    token: String,
    play_cache: Arc<DlsitePlayCache>,
) -> anyhow::Result<String> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let state = MediaServerState {
        db,
        cache_dir,
        token,
        play_cache,
    };
    let router = media_router(state);

    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, router).await {
            tracing::error!("Embedded media server exited: {}", e);
        }
    });

    Ok(format!("http://127.0.0.1:{}", addr.port()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_http_byte_ranges() {
        assert_eq!(parse_range_header("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range_header("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_range_header("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range_header("bytes=1000-1100", 1000), None);
    }
}
