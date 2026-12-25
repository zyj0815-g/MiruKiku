use crate::db::DlsitePurchaseInsert;
use crate::dlsite::apply_proxy_config;
use crate::models::{
    DlsitePlayTreeResponse, DownloadTaskState, MediaEntry, MountedSubtitle, StoredCookie,
    StoredDlsiteSession,
};
use crate::scanner::classify_extension;
use crate::subtitle::normalize_stem_for_match;
use anyhow::{anyhow, Context, Result};
use chrono::{DateTime, NaiveDateTime, Utc};
use reqwest::cookie::Jar;
use reqwest::header::{HeaderMap, CONTENT_DISPOSITION, LOCATION, REFERER, SET_COOKIE};
use reqwest::redirect::Policy;
use reqwest::{Client, StatusCode};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::sync::RwLock;
use url::Url;

const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const PLAY_ORIGIN: &str = "https://play.dlsite.com/";
const PLAY_LOGIN_URL: &str = "https://play.dlsite.com/login/";
const PLAY_AUTHORIZE_URL: &str = "https://play.dlsite.com/api/authorize";

const CONTENT_COUNT_V4: &str = "https://play.dlsite.com/api/v4/content/count";
const CONTENT_SALES_V4: &str = "https://play.dlsite.com/api/v4/content/sales";
const CONTENT_WORKS_V4: &str = "https://play.dlsite.com/api/v4/content/works";

const CONTENT_COUNT_V3: &str = "https://play.dlsite.com/api/v3/content/count";
const CONTENT_SALES_V3: &str = "https://play.dlsite.com/api/v3/content/sales";
const CONTENT_WORKS_V3: &str = "https://play.dlsite.com/api/v3/content/works";

const DOWNLOAD_V3_URL: &str = "https://play.dlsite.com/api/v3/download";
const SIGN_COOKIE_PRIMARY: &str = "https://play.dl.dlsite.com/api/v3/download/sign/cookie";
const SIGN_COOKIE_FALLBACK: &str = "https://play.dlsite.com/api/download/sign/cookie";

// --- Cookie & HTTP Client Helpers ---

pub fn is_allowed_dlsite_cookie_domain(raw_domain: &str) -> bool {
    let d = raw_domain.trim().trim_start_matches('.').to_ascii_lowercase();
    d == "dlsite.com" || d.ends_with(".dlsite.com")
}

pub fn should_skip_cookie_name(name: &str) -> bool {
    let n = name.trim();
    n.is_empty() || n.starts_with("cf_") || n.starts_with("__cf")
}

pub fn build_cookie_jar(cookies: &[StoredCookie]) -> Arc<Jar> {
    let jar = Jar::default();
    for c in cookies {
        if c.name.trim().is_empty() {
            continue;
        }
        let path = if c.path.trim().is_empty() {
            "/"
        } else {
            c.path.trim()
        };
        let trimmed_domain = c.domain.trim();
        let clean_host = trimmed_domain.trim_start_matches('.');
        if clean_host.is_empty() || !is_allowed_dlsite_cookie_domain(clean_host) {
            continue;
        }

        if trimmed_domain.starts_with('.') || clean_host.eq_ignore_ascii_case("dlsite.com") {
            let header = format!(
                "{}={}; Domain=.{}; Path={}",
                c.name, c.value, clean_host, path
            );
            if let Ok(url) = Url::parse("https://play.dlsite.com/") {
                jar.add_cookie_str(&header, &url);
            }
        } else {
            let header = format!("{}={}; Path={}", c.name, c.value, path);
            if let Ok(url) = Url::parse(&format!("https://{}/", clean_host)) {
                jar.add_cookie_str(&header, &url);
            }
        }
    }
    Arc::new(jar)
}

pub fn build_authed_client(
    jar: Arc<Jar>,
    proxy_mode: &str,
    proxy_url: &str,
    follow_redirects: bool,
    request_timeout: Option<Duration>,
) -> Result<Client> {
    let policy = if follow_redirects {
        Policy::limited(10)
    } else {
        Policy::none()
    };
    let mut builder = Client::builder()
        .user_agent(BROWSER_USER_AGENT)
        .cookie_provider(jar)
        .redirect(policy)
        .connect_timeout(Duration::from_secs(20));

    if let Some(t) = request_timeout {
        builder = builder.timeout(t);
    }

    let builder = apply_proxy_config(builder, proxy_mode, proxy_url)?;
    Ok(builder.build()?)
}

pub fn parse_cookie_header_string(raw: &str) -> Vec<StoredCookie> {
    let trimmed = raw
        .trim()
        .strip_prefix("Cookie:")
        .or_else(|| raw.trim().strip_prefix("cookie:"))
        .unwrap_or(raw.trim());

    let mut out = Vec::new();
    for part in trimmed.split(';') {
        let seg = part.trim();
        if seg.is_empty() {
            continue;
        }
        let Some((name, value)) = seg.split_once('=') else {
            continue;
        };
        let n = name.trim();
        let v = value.trim();
        if n.is_empty() || should_skip_cookie_name(n) {
            continue;
        }
        out.push(StoredCookie {
            name: n.to_string(),
            value: v.to_string(),
            domain: ".dlsite.com".to_string(),
            path: "/".to_string(),
            secure: true,
            http_only: false,
        });
    }
    out
}

pub fn merge_set_cookie_headers(
    cookies: &mut Vec<StoredCookie>,
    headers: &HeaderMap,
    fallback_host: &str,
) {
    for val in headers.get_all(SET_COOKIE).iter() {
        let Ok(raw) = val.to_str() else {
            continue;
        };
        let mut parts = raw.split(';').map(str::trim);
        let Some(first) = parts.next() else {
            continue;
        };
        let Some((name, value)) = first.split_once('=') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || should_skip_cookie_name(name) {
            continue;
        }

        let mut domain = fallback_host.to_string();
        let mut path = "/".to_string();
        let mut secure = false;
        let mut http_only = false;
        let mut expired = false;

        for attr in parts {
            let lower = attr.to_ascii_lowercase();
            if let Some(d) = attr
                .split_once('=')
                .filter(|(k, _)| k.trim().eq_ignore_ascii_case("domain"))
                .map(|(_, v)| v.trim())
            {
                if !d.is_empty() {
                    domain = if d.starts_with('.') {
                        d.to_ascii_lowercase()
                    } else {
                        format!(".{}", d.to_ascii_lowercase())
                    };
                }
            } else if let Some(p) = attr
                .split_once('=')
                .filter(|(k, _)| k.trim().eq_ignore_ascii_case("path"))
                .map(|(_, v)| v.trim())
            {
                if !p.is_empty() {
                    path = p.to_string();
                }
            } else if let Some(max_age) = attr
                .split_once('=')
                .filter(|(k, _)| k.trim().eq_ignore_ascii_case("max-age"))
                .and_then(|(_, v)| v.trim().parse::<i64>().ok())
            {
                if max_age <= 0 {
                    expired = true;
                }
            } else if lower == "secure" {
                secure = true;
            } else if lower == "httponly" {
                http_only = true;
            }
        }

        if !is_allowed_dlsite_cookie_domain(&domain) {
            continue;
        }

        cookies.retain(|c| {
            !(c.name == name && c.domain.eq_ignore_ascii_case(&domain) && c.path == path)
        });
        if !expired {
            cookies.push(StoredCookie {
                name: name.to_string(),
                value: value.to_string(),
                domain,
                path,
                secure,
                http_only,
            });
        }
    }
}

fn extract_customer_id(value: &Value) -> Option<String> {
    match value.get("customer_id") {
        Some(Value::String(id)) if !id.trim().is_empty() && id.trim() != "0" => {
            Some(id.trim().to_string())
        }
        Some(Value::Number(n)) if n.as_u64().is_some_and(|v| v > 0) => Some(n.to_string()),
        _ => None,
    }
}

async fn try_authorize(client: &Client) -> Result<Option<String>> {
    let resp = client
        .get(PLAY_AUTHORIZE_URL)
        .header(REFERER, PLAY_ORIGIN)
        .header("Accept", "application/json")
        .send()
        .await?;
    if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Ok(None);
    }
    let val: Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };
    Ok(extract_customer_id(&val))
}

async fn probe_content_count(client: &Client, url: &str) -> Result<Option<(u64, usize)>> {
    let resp = client
        .get(url)
        .query(&[("last", 0)])
        .header(REFERER, PLAY_ORIGIN)
        .header("Accept", "application/json")
        .send()
        .await?;
    if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(anyhow!("content/count HTTP {}", resp.status()));
    }
    let val: Value = resp.json().await?;
    let user_count = val.get("user").and_then(|v| v.as_u64()).unwrap_or(0);
    let page_limit = val
        .get("page_limit")
        .and_then(|v| v.as_u64())
        .map(|v| (v as usize).clamp(1, 100))
        .unwrap_or(50);
    Ok(Some((user_count, page_limit)))
}

/// Validate a captured cookie set, performing the `play.dlsite.com/login/` handshake
/// if needed so any newly issued Play session cookies are persisted.
pub async fn validate_and_finalize_session(
    mut cookies: Vec<StoredCookie>,
    proxy_mode: &str,
    proxy_url: &str,
) -> Result<Option<StoredDlsiteSession>> {
    cookies.retain(|c| !should_skip_cookie_name(&c.name) && is_allowed_dlsite_cookie_domain(&c.domain));
    if cookies.is_empty() {
        return Ok(None);
    }

    let jar = build_cookie_jar(&cookies);
    let client = build_authed_client(
        jar.clone(),
        proxy_mode,
        proxy_url,
        false,
        Some(Duration::from_secs(20)),
    )?;

    let mut customer_id = try_authorize(&client).await.unwrap_or(None);

    if customer_id.is_none() {
        // Perform manual redirect handshake from play.dlsite.com/login/ to capture Set-Cookie headers
        let mut current = Url::parse(PLAY_LOGIN_URL)?;
        for _ in 0..8 {
            let resp = match client
                .get(current.clone())
                .header(REFERER, PLAY_ORIGIN)
                .send()
                .await
            {
                Ok(r) => r,
                Err(_) => break,
            };
            let host = current.host_str().unwrap_or("play.dlsite.com").to_string();
            merge_set_cookie_headers(&mut cookies, resp.headers(), &host);

            if resp.status().is_redirection() {
                if let Some(loc) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) {
                    if let Ok(next) = current.join(loc) {
                        if next
                            .host_str()
                            .is_some_and(is_allowed_dlsite_cookie_domain)
                        {
                            current = next;
                            continue;
                        }
                    }
                }
            }
            break;
        }

        // Rebuild jar with any newly captured cookies and re-check authorize
        let jar2 = build_cookie_jar(&cookies);
        let client2 = build_authed_client(
            jar2,
            proxy_mode,
            proxy_url,
            true,
            Some(Duration::from_secs(20)),
        )?;
        customer_id = try_authorize(&client2).await.unwrap_or(None);

        let count_ok = probe_content_count(&client2, CONTENT_COUNT_V4)
            .await
            .ok()
            .flatten()
            .is_some()
            || probe_content_count(&client2, CONTENT_COUNT_V3)
                .await
                .ok()
                .flatten()
                .is_some();

        if customer_id.is_none() && !count_ok {
            return Ok(None);
        }
        return Ok(Some(StoredDlsiteSession {
            customer_id,
            logged_in_at: Utc::now().to_rfc3339(),
            cookies,
        }));
    }

    // Confirm content/count works too (or retry handshake if not)
    let count_ok = probe_content_count(&client, CONTENT_COUNT_V4)
        .await
        .ok()
        .flatten()
        .is_some()
        || probe_content_count(&client, CONTENT_COUNT_V3)
            .await
            .ok()
            .flatten()
            .is_some();

    if !count_ok {
        return Ok(None);
    }

    Ok(Some(StoredDlsiteSession {
        customer_id,
        logged_in_at: Utc::now().to_rfc3339(),
        cookies,
    }))
}

// --- Purchased Works Sync ---

fn normalize_url(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if s.starts_with("//") {
        Some(format!("https:{}", s))
    } else if s.starts_with("http://") || s.starts_with("https://") {
        Some(s.to_string())
    } else {
        Some(format!("https://{}", s.trim_start_matches('/')))
    }
}

fn map_play_work_type(code: Option<&str>) -> String {
    match code.map(|s| s.to_ascii_uppercase()).as_deref() {
        Some("SOU" | "MUS") => "audio".to_string(),
        Some("MNG" | "ICG" | "ET3" | "KSV" | "NRE" | "COM" | "SCM" | "MAG") => "comic".to_string(),
        Some(
            "RPG" | "ADV" | "SLN" | "ACT" | "ACN" | "QIZ" | "PZL" | "TBL" | "STG" | "DNV" | "TYP"
            | "ETC",
        ) => "game".to_string(),
        _ => "mixed".to_string(),
    }
}

fn map_play_age_rating(val: Option<&Value>) -> String {
    let Some(v) = val else {
        return "unknown".to_string();
    };
    if let Some(n) = v.as_i64() {
        return match n {
            1 => "all".to_string(),
            2 => "r15".to_string(),
            3 => "r18".to_string(),
            _ => "unknown".to_string(),
        };
    }
    if let Some(s) = v.as_str() {
        let lower = s.to_ascii_lowercase();
        if lower.contains("18") || lower.contains("adult") || lower.contains("r-18") {
            return "r18".to_string();
        }
        if lower.contains("15") || lower.contains("r-15") {
            return "r15".to_string();
        }
        if lower.contains("all") || lower.contains("general") || lower.contains("全") {
            return "all".to_string();
        }
    }
    "unknown".to_string()
}

fn localized_text(val: Option<&Value>, locale: &str) -> Option<String> {
    let v = val?;
    if let Some(s) = v.as_str() {
        let t = s.trim();
        return if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        };
    }
    let map = v.as_object()?;
    for key in [locale, "zh_CN", "zh_TW", "ja_JP", "en_US"] {
        if let Some(s) = map.get(key).and_then(|x| x.as_str()) {
            let t = s.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    map.values()
        .find_map(|x| x.as_str().map(str::trim).filter(|s| !s.is_empty()))
        .map(str::to_string)
}

fn normalize_datetime_str(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Utc).format("%Y-%m-%d").to_string());
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S", "%Y-%m-%d", "%Y/%m/%d"] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(ndt.format("%Y-%m-%d").to_string());
        }
    }
    if s.len() >= 10 && s.as_bytes().get(4) == Some(&b'-') && s.as_bytes().get(7) == Some(&b'-') {
        return Some(s[..10].to_string());
    }
    Some(s.to_string())
}

pub fn parse_purchase_sales_json(body: &str) -> Result<Vec<(String, Option<String>)>> {
    let root: Value = serde_json::from_str(body).context("Invalid sales JSON")?;
    let arr = root
        .as_array()
        .ok_or_else(|| anyhow!("Expected array from content/sales"))?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(code) = item
            .get("workno")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let sales_date = normalize_datetime_str(item.get("sales_date").and_then(|v| v.as_str()));
        out.push((code, sales_date));
    }
    Ok(out)
}

pub fn parse_play_work_item(
    item: &Value,
    sales_date_map: &HashMap<String, Option<String>>,
    locale: &str,
) -> Option<DlsitePurchaseInsert> {
    let work_code = item
        .get("workno")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty())?;

    let title = localized_text(item.get("name"), locale).unwrap_or_else(|| work_code.clone());
    let dlsite_work_type = item
        .get("work_type")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let work_type = map_play_work_type(dlsite_work_type.as_deref());

    // v4 prefers original_maker when present; fallback to maker
    let maker_obj = item
        .get("original_maker")
        .filter(|v| v.is_object())
        .or_else(|| item.get("maker"));
    let circle_id = maker_obj
        .and_then(|m| m.get("id"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let circle_name = maker_obj.and_then(|m| localized_text(m.get("name"), locale));

    let age_rating = map_play_age_rating(
        item.get("age").or_else(|| item.get("age_category")),
    );

    // v4 uses images.{main,thumb}; v3 uses work_files.{main,sam}
    let cover_url = item
        .get("images")
        .and_then(|i| i.get("main"))
        .or_else(|| item.get("work_files").and_then(|w| w.get("main")))
        .and_then(|v| v.as_str())
        .and_then(normalize_url);
    let thumb_url = item
        .get("images")
        .and_then(|i| i.get("thumb"))
        .or_else(|| item.get("work_files").and_then(|w| w.get("sam")))
        .and_then(|v| v.as_str())
        .and_then(normalize_url)
        .or_else(|| cover_url.clone());

    let purchased_at = sales_date_map
        .get(&work_code)
        .cloned()
        .flatten()
        .or_else(|| normalize_datetime_str(item.get("sales_date").and_then(|v| v.as_str())));
    let release_date = normalize_datetime_str(
        item.get("release_date")
            .or_else(|| item.get("regist_date"))
            .and_then(|v| v.as_str()),
    );
    let updated_at = normalize_datetime_str(
        item.get("last_release_date")
            .or_else(|| item.get("upgrade_date"))
            .and_then(|v| v.as_str()),
    );

    let content_size_bytes = item
        .get("pc_file_size")
        .or_else(|| item.get("content_size"))
        .and_then(|v| v.as_i64().or_else(|| v.as_u64().map(|u| u as i64)))
        .unwrap_or(0);
    let downloadable = item
        .get("downloadable")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let mut cvs = Vec::new();
    let mut tags = Vec::new();
    if let Some(tag_arr) = item.get("tags").and_then(|v| v.as_array()) {
        for t in tag_arr {
            let class = t
                .get("classification")
                .or_else(|| t.get("class"))
                .and_then(|v| v.as_str())
                .unwrap_or_default();
            let Some(name) = t.get("name").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            if class == "voice_by" {
                if !cvs.iter().any(|x| x == name) {
                    cvs.push(name.to_string());
                }
            } else if !matches!(
                class,
                "created_by" | "scenario_by" | "illust_by" | "music_by"
            ) && !tags.iter().any(|x| x == name)
            {
                tags.push(name.to_string());
            }
        }
    }

    Some(DlsitePurchaseInsert {
        work_code,
        title,
        work_type,
        dlsite_work_type,
        circle_name,
        circle_id,
        age_rating,
        cover_url,
        thumb_url,
        purchased_at,
        release_date,
        updated_at,
        content_size_bytes,
        downloadable,
        cvs,
        tags,
    })
}

pub fn parse_play_works_response(
    body: &str,
    sales_date_map: &HashMap<String, Option<String>>,
    locale: &str,
) -> Result<Vec<DlsitePurchaseInsert>> {
    let root: Value = serde_json::from_str(body).context("Invalid works JSON")?;
    let arr = root
        .get("works")
        .and_then(|v| v.as_array())
        .or_else(|| root.as_array())
        .ok_or_else(|| anyhow!("Missing works array in DLsite Play response"))?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        if let Some(parsed) = parse_play_work_item(item, sales_date_map, locale) {
            out.push(parsed);
        }
    }
    Ok(out)
}

pub async fn fetch_purchased_works(
    session: &StoredDlsiteSession,
    proxy_mode: &str,
    proxy_url: &str,
    locale: &str,
) -> Result<(usize, Vec<DlsitePurchaseInsert>)> {
    let jar = build_cookie_jar(&session.cookies);
    let client = build_authed_client(
        jar,
        proxy_mode,
        proxy_url,
        true,
        Some(Duration::from_secs(30)),
    )?;

    // 1. Probe content/count (v4 -> v3 fallback)
    let (use_v4, page_limit) = match probe_content_count(&client, CONTENT_COUNT_V4).await {
        Ok(Some((_, limit))) => (true, limit),
        Ok(None) => return Err(anyhow!("DLsite 登录状态已失效，请重新登录。")),
        Err(_) => match probe_content_count(&client, CONTENT_COUNT_V3).await {
            Ok(Some((_, limit))) => (false, limit),
            Ok(None) => return Err(anyhow!("DLsite 登录状态已失效，请重新登录。")),
            Err(e) => return Err(anyhow!("无法访问 DLsite Play 已购统计接口：{}", e)),
        },
    };

    // 2. Fetch sales list
    let sales_url = if use_v4 {
        CONTENT_SALES_V4
    } else {
        CONTENT_SALES_V3
    };
    let sales_resp = client
        .get(sales_url)
        .query(&[("last", 0)])
        .header(REFERER, PLAY_ORIGIN)
        .header("Accept", "application/json")
        .send()
        .await?;
    if sales_resp.status() == StatusCode::UNAUTHORIZED || sales_resp.status() == StatusCode::FORBIDDEN
    {
        return Err(anyhow!("DLsite 登录状态已失效，请重新登录。"));
    }
    if !sales_resp.status().is_success() {
        return Err(anyhow!("获取已购列表失败：HTTP {}", sales_resp.status()));
    }
    let sales_body = sales_resp.text().await?;
    let sales = parse_purchase_sales_json(&sales_body)?;
    let total_sales = sales.len();
    if sales.is_empty() {
        return Ok((0, Vec::new()));
    }

    let mut sales_date_map: HashMap<String, Option<String>> = HashMap::with_capacity(sales.len());
    let mut all_codes: Vec<String> = Vec::with_capacity(sales.len());
    for (code, date) in sales {
        if !sales_date_map.contains_key(&code) {
            all_codes.push(code.clone());
        }
        sales_date_map.insert(code, date);
    }

    // 3. Batch fetch metadata (v4 first, v3 fallback)
    let mut by_code: BTreeMap<String, DlsitePurchaseInsert> = BTreeMap::new();
    let batch_size = page_limit.clamp(1, 100);
    for chunk in all_codes.chunks(batch_size) {
        let mut fetched_body: Option<String> = None;

        if use_v4 {
            let payload = serde_json::json!({ "worknos": chunk });
            let resp = client
                .post(CONTENT_WORKS_V4)
                .header(REFERER, PLAY_ORIGIN)
                .header("Accept", "application/json")
                .json(&payload)
                .send()
                .await;
            if let Ok(r) = resp {
                if r.status().is_success() {
                    fetched_body = r.text().await.ok();
                } else if r.status() == StatusCode::UNAUTHORIZED {
                    return Err(anyhow!("DLsite 登录状态已失效，请重新登录。"));
                }
            }
        }

        if fetched_body.is_none() {
            let resp = client
                .post(CONTENT_WORKS_V3)
                .header(REFERER, PLAY_ORIGIN)
                .header("Accept", "application/json")
                .json(chunk)
                .send()
                .await?;
            if resp.status() == StatusCode::UNAUTHORIZED {
                return Err(anyhow!("DLsite 登录状态已失效，请重新登录。"));
            }
            if resp.status().is_success() {
                fetched_body = resp.text().await.ok();
            } else {
                tracing::warn!(
                    "content/works v3 returned HTTP {} for batch of {}",
                    resp.status(),
                    chunk.len()
                );
            }
        }

        if let Some(body) = fetched_body {
            if let Ok(parsed) = parse_play_works_response(&body, &sales_date_map, locale) {
                for item in parsed {
                    by_code.insert(item.work_code.clone(), item);
                }
            }
        }
    }

    // 4. Add stub rows for any purchased worknos omitted from metadata batch
    for code in &all_codes {
        by_code
            .entry(code.clone())
            .or_insert_with(|| DlsitePurchaseInsert {
                work_code: code.clone(),
                title: code.clone(),
                work_type: "mixed".to_string(),
                dlsite_work_type: None,
                circle_name: None,
                circle_id: None,
                age_rating: "unknown".to_string(),
                cover_url: None,
                thumb_url: None,
                purchased_at: sales_date_map.get(code).cloned().flatten(),
                release_date: None,
                updated_at: None,
                content_size_bytes: 0,
                downloadable: true,
                cvs: Vec::new(),
                tags: Vec::new(),
            });
    }

    Ok((total_sales, by_code.into_values().collect()))
}

// --- Play Signed Token Cache & ZipTree ---

#[derive(Clone)]
pub struct CachedPlayToken {
    pub base_url: String,
    pub expires_at: DateTime<Utc>,
    pub jar: Arc<Jar>,
}

pub struct DlsitePlayCache {
    tokens: RwLock<HashMap<String, CachedPlayToken>>,
}

impl Default for DlsitePlayCache {
    fn default() -> Self {
        Self::new()
    }
}

impl DlsitePlayCache {
    pub fn new() -> Self {
        Self {
            tokens: RwLock::new(HashMap::new()),
        }
    }

    pub async fn invalidate_work(&self, work_code: &str) {
        self.tokens
            .write()
            .await
            .remove(&work_code.trim().to_uppercase());
    }

    pub async fn clear_all(&self) {
        self.tokens.write().await.clear();
    }

    pub async fn get_or_refresh_token(
        &self,
        work_code: &str,
        session: &StoredDlsiteSession,
        proxy_mode: &str,
        proxy_url: &str,
        force_refresh: bool,
    ) -> Result<CachedPlayToken> {
        let code = work_code.trim().to_uppercase();
        if !force_refresh {
            let guard = self.tokens.read().await;
            if let Some(tok) = guard.get(&code) {
                if tok.expires_at > Utc::now() + chrono::Duration::seconds(60) {
                    return Ok(tok.clone());
                }
            }
        }

        let jar = build_cookie_jar(&session.cookies);
        let client = build_authed_client(
            jar.clone(),
            proxy_mode,
            proxy_url,
            true,
            Some(Duration::from_secs(20)),
        )?;

        let mut last_err = String::new();
        let mut token_json: Option<Value> = None;
        for endpoint in [SIGN_COOKIE_PRIMARY, SIGN_COOKIE_FALLBACK] {
            match client
                .get(endpoint)
                .query(&[("workno", &code)])
                .header(REFERER, PLAY_ORIGIN)
                .header("Accept", "application/json")
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(val) = resp.json::<Value>().await {
                        if val.get("url").and_then(|v| v.as_str()).is_some() {
                            token_json = Some(val);
                            break;
                        }
                    }
                    last_err = format!("{} 返回格式异常", endpoint);
                }
                Ok(resp) => {
                    last_err = format!("HTTP {} ({})", resp.status(), endpoint);
                }
                Err(e) => {
                    last_err = format!("请求失败 ({}): {}", endpoint, e);
                }
            }
        }

        let val = token_json.ok_or_else(|| {
            anyhow!("无法获取 {} 的 DLsite Play 播放授权（{}）", code, last_err)
        })?;

        let mut base_url = val
            .get("url")
            .and_then(|v| v.as_str())
            .ok_or_else(|| anyhow!("sign/cookie 缺少 url 字段"))?
            .trim()
            .to_string();
        if !base_url.ends_with('/') {
            base_url.push('/');
        }

        let parsed_base = Url::parse(&base_url).context("无效的 DLsite Play CDN URL")?;
        if let Some(cookies_map) = val.get("cookies").and_then(|v| v.as_object()) {
            for (k, v) in cookies_map {
                let val_str = v.as_str().unwrap_or_default();
                let header = format!("{}={}; Path=/", k, val_str);
                jar.add_cookie_str(&header, &parsed_base);
            }
        }

        let expires_at = parse_token_expiry(val.get("expires"))
            .unwrap_or_else(|| Utc::now() + chrono::Duration::minutes(15));

        let cached = CachedPlayToken {
            base_url,
            expires_at,
            jar,
        };
        self.tokens.write().await.insert(code, cached.clone());
        Ok(cached)
    }

    pub async fn fetch_play_file_bytes(
        &self,
        work_code: &str,
        optimized_name: &str,
        revision: Option<&str>,
        session: &StoredDlsiteSession,
        proxy_mode: &str,
        proxy_url: &str,
    ) -> Result<Vec<u8>> {
        for attempt in 0..2 {
            let token = self
                .get_or_refresh_token(work_code, session, proxy_mode, proxy_url, attempt == 1)
                .await?;
            let client = build_authed_client(
                token.jar.clone(),
                proxy_mode,
                proxy_url,
                true,
                Some(Duration::from_secs(30)),
            )?;
            let url = format!("{}optimized/{}", token.base_url, optimized_name);
            let mut req = client.get(&url).header(REFERER, PLAY_ORIGIN);
            if let Some(rev) = revision.filter(|s| !s.is_empty()) {
                req = req.query(&[("v", rev)]);
            }
            let resp = req.send().await?;
            if resp.status() == StatusCode::FORBIDDEN && attempt == 0 {
                self.invalidate_work(work_code).await;
                continue;
            }
            if !resp.status().is_success() {
                return Err(anyhow!("拉取云端文件失败：HTTP {}", resp.status()));
            }
            return Ok(resp.bytes().await?.to_vec());
        }
        Err(anyhow!("拉取云端文件失败：鉴权重试已耗尽"))
    }
}

fn parse_token_expiry(val: Option<&Value>) -> Option<DateTime<Utc>> {
    let v = val?;
    if let Some(ts) = v.as_i64() {
        return DateTime::<Utc>::from_timestamp(ts, 0);
    }
    let s = v.as_str()?.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Utc));
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc));
        }
    }
    None
}

fn parse_ziptree_value(
    work_code: &str,
    data: &Value,
    media_base_url: &str,
    media_token: &str,
    mounted_subtitles: &[MountedSubtitle],
) -> Result<DlsitePlayTreeResponse> {
    let revision = data
        .get("revision")
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_i64().map(|n| n.to_string()))
        });
    let playfile_map = data
        .get("playfile")
        .and_then(|v| v.as_object())
        .ok_or_else(|| anyhow!("ziptree.json 缺少 playfile 字段"))?;
    let tree_arr = data
        .get("tree")
        .and_then(|v| v.as_array())
        .ok_or_else(|| anyhow!("ziptree.json 缺少 tree 字段"))?;

    let mut entries: Vec<MediaEntry> = Vec::new();
    let mut next_id: i64 = -1;

    fn walk_nodes(
        nodes: &[Value],
        parent_vpath: &str,
        work_code: &str,
        revision: &Option<String>,
        playfile_map: &serde_json::Map<String, Value>,
        media_base_url: &str,
        media_token: &str,
        next_id: &mut i64,
        out: &mut Vec<MediaEntry>,
    ) {
        for node in nodes {
            let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
            let name = node
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if name.is_empty() || ntype == "hidden" {
                continue;
            }
            let vpath = if parent_vpath.is_empty() {
                name.to_string()
            } else {
                format!("{}/{}", parent_vpath, name)
            };

            if ntype == "folder" {
                let id = *next_id;
                *next_id -= 1;
                out.push(MediaEntry {
                    id,
                    work_id: 0,
                    virtual_path: vpath.clone(),
                    name: name.to_string(),
                    parent_path: parent_vpath.to_string(),
                    is_dir: true,
                    is_archive_container: false,
                    archive_path: None,
                    inner_path: None,
                    kind: "dir".to_string(),
                    size_bytes: 0,
                    duration_sec: None,
                    audio_format: None,
                    sample_rate: None,
                    bitrate_kbps: None,
                    matched_subtitle_id: None,
                    media_url: None,
                    last_position: 0.0,
                    mounted_subtitle_path: None,
                    mounted_subtitle_name: None,
                    remote_work_code: Some(work_code.to_string()),
                    remote_optimized_name: None,
                    remote_revision: revision.clone(),
                    is_scrambled: false,
                });
                if let Some(children) = node.get("children").and_then(|v| v.as_array()) {
                    walk_nodes(
                        children,
                        &vpath,
                        work_code,
                        revision,
                        playfile_map,
                        media_base_url,
                        media_token,
                        next_id,
                        out,
                    );
                }
            } else if ntype == "file" {
                let hashname = node
                    .get("hashname")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let pf = playfile_map.get(hashname);
                let pf_type = pf
                    .and_then(|p| p.get("type"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let typed_obj = pf.and_then(|p| p.get(pf_type));
                let optimized = typed_obj.and_then(|t| t.get("optimized"));

                let opt_name = optimized
                    .and_then(|o| o.get("name"))
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let opt_len = optimized
                    .and_then(|o| o.get("length"))
                    .and_then(|v| v.as_i64())
                    .or_else(|| pf.and_then(|p| p.get("length")).and_then(|v| v.as_i64()))
                    .unwrap_or(0);
                let duration_sec = optimized
                    .and_then(|o| o.get("duration"))
                    .or_else(|| typed_obj.and_then(|t| t.get("duration")))
                    .and_then(|v| v.as_f64());
                let is_scrambled = pf_type == "image"
                    && optimized
                        .and_then(|o| o.get("crypt"))
                        .map(|v| match v {
                            Value::Bool(b) => *b,
                            Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
                            Value::String(s) => !s.is_empty() && s != "0" && s != "false",
                            _ => false,
                        })
                        .unwrap_or(false);

                let ext_kind = classify_extension(name);
                let kind = if pf_type == "audio" {
                    "audio"
                } else if pf_type == "image" {
                    "image"
                } else if pf_type == "pdf" {
                    "pdf"
                } else if ext_kind == "subtitle" {
                    "subtitle"
                } else if ext_kind == "text" {
                    "text"
                } else if matches!(ext_kind, "audio" | "image" | "pdf") {
                    ext_kind
                } else {
                    "other"
                };

                let audio_format = if kind == "audio" {
                    Path::new(name)
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|s| s.to_ascii_uppercase())
                } else {
                    None
                };

                let media_url = opt_name.as_ref().map(|oname| {
                    let rev_q = revision
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .map(|r| format!("&v={}", urlencoding::encode(r)))
                        .unwrap_or_default();
                    format!(
                        "{}/media/play/{}/{}?token={}&name={}{}",
                        media_base_url,
                        urlencoding::encode(work_code),
                        oname,
                        urlencoding::encode(media_token),
                        urlencoding::encode(name),
                        rev_q
                    )
                });

                let id = *next_id;
                *next_id -= 1;
                out.push(MediaEntry {
                    id,
                    work_id: 0,
                    virtual_path: vpath,
                    name: name.to_string(),
                    parent_path: parent_vpath.to_string(),
                    is_dir: false,
                    is_archive_container: false,
                    archive_path: None,
                    inner_path: None,
                    kind: kind.to_string(),
                    size_bytes: opt_len,
                    duration_sec,
                    audio_format,
                    sample_rate: None,
                    bitrate_kbps: None,
                    matched_subtitle_id: None,
                    media_url,
                    last_position: 0.0,
                    mounted_subtitle_path: None,
                    mounted_subtitle_name: None,
                    remote_work_code: Some(work_code.to_string()),
                    remote_optimized_name: opt_name,
                    remote_revision: revision.clone(),
                    is_scrambled,
                });
            }
        }
    }

    walk_nodes(
        tree_arr,
        "",
        work_code,
        &revision,
        playfile_map,
        media_base_url,
        media_token,
        &mut next_id,
        &mut entries,
    );

    // Sort folders first, then natural order
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| natord::compare_ignore_case(&a.virtual_path, &b.virtual_path))
    });

    // Auto-match in-ziptree subtitles to audio tracks
    let sub_stems: Vec<(i64, String, String)> = entries
        .iter()
        .filter(|e| !e.is_dir && e.kind == "subtitle")
        .map(|e| (e.id, e.parent_path.clone(), normalize_stem_for_match(&e.name)))
        .collect();
    if !sub_stems.is_empty() {
        for e in entries.iter_mut() {
            if e.is_dir || e.kind != "audio" {
                continue;
            }
            let stem = normalize_stem_for_match(&e.name);
            if stem.is_empty() {
                continue;
            }
            let found = sub_stems
                .iter()
                .find(|(_, p, s)| p == &e.parent_path && s == &stem)
                .or_else(|| sub_stems.iter().find(|(_, _, s)| s == &stem));
            if let Some((sub_id, _, _)) = found {
                e.matched_subtitle_id = Some(*sub_id);
            }
        }
    }

    // Overlay persistent mounted subtitles
    let mounted_map: HashMap<&str, &MountedSubtitle> = mounted_subtitles
        .iter()
        .map(|m| (m.track_vpath.as_str(), m))
        .collect();
    for e in entries.iter_mut() {
        if let Some(m) = mounted_map.get(e.virtual_path.as_str()) {
            e.mounted_subtitle_path = Some(m.subtitle_path.clone());
            e.mounted_subtitle_name = Some(m.subtitle_name.clone());
        }
    }

    Ok(DlsitePlayTreeResponse {
        work_code: work_code.to_string(),
        playable: true,
        message: None,
        revision,
        files: entries,
        mounted_subtitles: mounted_subtitles.to_vec(),
    })
}

pub async fn fetch_play_tree(
    cache: &DlsitePlayCache,
    work_code: &str,
    session: &StoredDlsiteSession,
    proxy_mode: &str,
    proxy_url: &str,
    media_base_url: &str,
    media_token: &str,
    mounted_subtitles: &[MountedSubtitle],
) -> Result<DlsitePlayTreeResponse> {
    let code = work_code.trim().to_uppercase();
    let token = match cache
        .get_or_refresh_token(&code, session, proxy_mode, proxy_url, false)
        .await
    {
        Ok(t) => t,
        Err(e) => {
            return Ok(DlsitePlayTreeResponse {
                work_code: code,
                playable: false,
                message: Some(format!("该作品暂不支持 DLsite Play 在线直读，可尝试下载到本地播放。（{}）", e)),
                revision: None,
                files: Vec::new(),
                mounted_subtitles: mounted_subtitles.to_vec(),
            });
        }
    };

    let client = build_authed_client(
        token.jar.clone(),
        proxy_mode,
        proxy_url,
        true,
        Some(Duration::from_secs(25)),
    )?;
    let ts = Utc::now().timestamp();
    let url = format!("{}ziptree.json", token.base_url);
    let resp = client
        .get(&url)
        .query(&[("v", ts)])
        .header(REFERER, PLAY_ORIGIN)
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(DlsitePlayTreeResponse {
            work_code: code,
            playable: false,
            message: Some(format!(
                "无法读取云端目录清单 (HTTP {})，该作品可能仅支持完整包下载。",
                resp.status()
            )),
            revision: None,
            files: Vec::new(),
            mounted_subtitles: mounted_subtitles.to_vec(),
        });
    }

    let data: Value = resp.json().await.context("Invalid ziptree.json payload")?;
    parse_ziptree_value(&code, &data, media_base_url, media_token, mounted_subtitles)
}

// --- Download Resolver & Manager ---

#[derive(Debug, Clone)]
pub struct DownloadPlan {
    pub urls: Vec<Url>,
    pub serial_numbers: Vec<(String, String)>,
}

fn extract_quoted_values(body: &str) -> Vec<String> {
    let mut values = Vec::new();
    for quote in ['"', '\''] {
        let mut start = None;
        for (idx, ch) in body.char_indices() {
            if ch != quote {
                continue;
            }
            if let Some(open) = start.take() {
                values.push(body[open..idx].to_string());
            } else {
                start = Some(idx + ch.len_utf8());
            }
        }
    }
    values
}

fn extract_download_links(page_url: &Url, body: &str) -> Vec<Url> {
    let mut links: Vec<Url> = extract_quoted_values(body)
        .into_iter()
        .filter_map(|v| page_url.join(&v).ok())
        .filter(|u| {
            let host = u.host_str().unwrap_or_default();
            let path = u.path();
            host.ends_with("dlsite.com")
                && path.contains("/download")
                && path.contains("product_id")
                && !path.contains("/split/")
                && !path.contains("/serial/")
        })
        .collect();
    links.sort();
    links.dedup();
    links
}

fn parse_split_part_number(url: &Url) -> Option<u32> {
    let mut segs = url.path_segments()?;
    while let Some(seg) = segs.next() {
        if seg == "number" {
            return segs.next()?.parse().ok();
        }
    }
    None
}

fn parse_split_links(page_url: &Url, body: &str) -> Vec<Url> {
    let mut parts: Vec<(u32, Url)> = extract_download_links(page_url, body)
        .into_iter()
        .filter_map(|u| Some((parse_split_part_number(&u)?, u)))
        .collect();
    parts.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    parts.dedup_by(|a, b| a.0 == b.0);
    parts.into_iter().map(|(_, u)| u).collect()
}

fn parse_serial_numbers(body: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let doc = scraper::Html::parse_document(body);
    let Ok(tr_sel) = scraper::Selector::parse("tr") else {
        return out;
    };
    let Ok(th_sel) = scraper::Selector::parse("th") else {
        return out;
    };
    let Ok(td_sel) = scraper::Selector::parse("td") else {
        return out;
    };
    for tr in doc.select(&tr_sel) {
        let label = tr
            .select(&th_sel)
            .next()
            .map(|e| e.text().collect::<String>().trim().to_string())
            .unwrap_or_default();
        if !label.contains("シリアル") && !label.to_ascii_lowercase().contains("serial") {
            continue;
        }
        let val = tr
            .select(&td_sel)
            .next()
            .map(|e| e.text().collect::<String>().trim().to_string())
            .unwrap_or_default();
        if !val.is_empty() {
            out.push((label, val));
        }
    }
    out
}

pub fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            other => other,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "download.zip".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn extract_filename_from_disposition(header_val: &str) -> Option<String> {
    for part in header_val.split(';') {
        let seg = part.trim();
        let lower = seg.to_ascii_lowercase();
        if lower.starts_with("filename*=") {
            let val = seg.split_once('=')?.1.trim().trim_matches('"');
            let encoded = val
                .split_once("''")
                .map(|(_, rest)| rest)
                .unwrap_or(val);
            let decoded = urlencoding::decode(encoded).ok()?.into_owned();
            if !decoded.trim().is_empty() {
                return Some(sanitize_filename(&decoded));
            }
        }
    }
    for part in header_val.split(';') {
        let seg = part.trim();
        let lower = seg.to_ascii_lowercase();
        if lower.starts_with("filename=") {
            let val = seg.split_once('=')?.1.trim().trim_matches('"');
            if !val.trim().is_empty() {
                return Some(sanitize_filename(val));
            }
        }
    }
    None
}

pub async fn resolve_download_plan(
    client_no_redirect: &Client,
    work_code: &str,
) -> Result<DownloadPlan> {
    let code = work_code.trim().to_uppercase();
    let resp = client_no_redirect
        .get(DOWNLOAD_V3_URL)
        .query(&[("workno", &code)])
        .header(REFERER, PLAY_ORIGIN)
        .send()
        .await?;

    if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
        return Err(anyhow!("DLsite 登录状态已失效，请重新登录。"));
    }

    if resp.status().is_redirection() {
        if let Some(loc_raw) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) {
            let base = Url::parse(DOWNLOAD_V3_URL)?;
            let loc = base.join(loc_raw)?;
            let path = loc.path();

            if path.contains("/split/") {
                let page = client_no_redirect
                    .get(loc.clone())
                    .header(REFERER, PLAY_ORIGIN)
                    .send()
                    .await?;
                let body = page.text().await?;
                let urls = parse_split_links(&loc, &body);
                if urls.is_empty() {
                    return Err(anyhow!("未能从分卷下载页解析到下载链接 ({})", loc));
                }
                return Ok(DownloadPlan {
                    urls,
                    serial_numbers: Vec::new(),
                });
            }

            if path.contains("/serial/") {
                let page = client_no_redirect
                    .get(loc.clone())
                    .header(REFERER, PLAY_ORIGIN)
                    .send()
                    .await?;
                let body = page.text().await?;
                let serials = parse_serial_numbers(&body);
                let urls = extract_download_links(&loc, &body);
                if urls.is_empty() {
                    return Err(anyhow!("未能从序列号下载页解析到下载链接 ({})", loc));
                }
                return Ok(DownloadPlan {
                    urls: vec![urls[0].clone()],
                    serial_numbers: serials,
                });
            }

            return Ok(DownloadPlan {
                urls: vec![loc],
                serial_numbers: Vec::new(),
            });
        }
    }

    // Fallback to www.dlsite.com direct download endpoints
    let sites: &[&str] = if code.starts_with("BJ") {
        &["books", "maniax", "home"]
    } else if code.starts_with("VJ") {
        &["pro", "soft", "maniax", "home"]
    } else {
        &["maniax", "home", "girls", "bl"]
    };
    for site in sites {
        let candidate = Url::parse(&format!(
            "https://www.dlsite.com/{}/download/=/product_id/{}.html",
            site, code
        ))?;
        let probe = client_no_redirect
            .get(candidate.clone())
            .header(REFERER, PLAY_ORIGIN)
            .send()
            .await;
        if let Ok(r) = probe {
            if r.status().is_redirection() || r.status().is_success() {
                return Ok(DownloadPlan {
                    urls: vec![candidate],
                    serial_numbers: Vec::new(),
                });
            }
        }
    }

    Err(anyhow!("未能解析 {} 的下载链接 (HTTP {})", code, resp.status()))
}

pub struct DownloadManager {
    tasks: RwLock<HashMap<String, DownloadTaskState>>,
    cancel_flags: RwLock<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            tasks: RwLock::new(HashMap::new()),
            cancel_flags: RwLock::new(HashMap::new()),
        }
    }

    pub async fn list_tasks(&self) -> Vec<DownloadTaskState> {
        let guard = self.tasks.read().await;
        let mut items: Vec<DownloadTaskState> = guard.values().cloned().collect();
        items.sort_by(|a, b| a.work_code.cmp(&b.work_code));
        items
    }

    pub async fn register_task(&self, initial: DownloadTaskState) -> Arc<AtomicBool> {
        let code = initial.work_code.clone();
        let flag = Arc::new(AtomicBool::new(false));
        self.tasks.write().await.insert(code.clone(), initial);
        self.cancel_flags.write().await.insert(code, flag.clone());
        flag
    }

    pub async fn is_active(&self, work_code: &str) -> bool {
        let guard = self.tasks.read().await;
        guard
            .get(&work_code.trim().to_uppercase())
            .is_some_and(|t| {
                matches!(
                    t.status.as_str(),
                    "queued" | "resolving" | "downloading" | "scanning"
                )
            })
    }

    pub async fn cancel_task(&self, work_code: &str) -> Result<()> {
        let code = work_code.trim().to_uppercase();
        if let Some(flag) = self.cancel_flags.read().await.get(&code) {
            flag.store(true, Ordering::SeqCst);
        }
        Ok(())
    }

    pub async fn update_task<F: FnOnce(&mut DownloadTaskState)>(
        &self,
        work_code: &str,
        f: F,
    ) -> Option<DownloadTaskState> {
        let mut guard = self.tasks.write().await;
        let state = guard.get_mut(work_code)?;
        f(state);
        Some(state.clone())
    }
}

pub async fn run_download_job(
    manager: Arc<DownloadManager>,
    work_code: String,
    session: StoredDlsiteSession,
    proxy_mode: String,
    proxy_url: String,
    target_dir: PathBuf,
    cancel_flag: Arc<AtomicBool>,
    on_progress: Option<Arc<dyn Fn(&DownloadTaskState) + Send + Sync>>,
) -> Result<Vec<String>> {
    let emit = |state: &DownloadTaskState| {
        if let Some(cb) = &on_progress {
            cb(state);
        }
    };

    if let Some(st) = manager
        .update_task(&work_code, |s| {
            s.status = "resolving".to_string();
        })
        .await
    {
        emit(&st);
    }

    let jar = build_cookie_jar(&session.cookies);
    let client_no_redir = build_authed_client(
        jar.clone(),
        &proxy_mode,
        &proxy_url,
        false,
        Some(Duration::from_secs(30)),
    )?;
    let client_stream = build_authed_client(jar, &proxy_mode, &proxy_url, true, None)?;

    let plan = resolve_download_plan(&client_no_redir, &work_code).await?;
    let total_parts = plan.urls.len();
    fs::create_dir_all(&target_dir)?;

    let multi_part = total_parts > 1 || !plan.serial_numbers.is_empty();
    let work_subdir = target_dir.join(&work_code);
    if multi_part {
        fs::create_dir_all(&work_subdir)?;
    }

    if !plan.serial_numbers.is_empty() {
        let serial_text = plan
            .serial_numbers
            .iter()
            .map(|(k, v)| format!("{}: {}", k, v))
            .collect::<Vec<_>>()
            .join("\n");
        let _ = fs::write(work_subdir.join("serial.txt"), serial_text);
    }

    let mut saved_paths: Vec<String> = Vec::new();
    let mut cumulative_downloaded: u64 = 0;

    for (idx, url) in plan.urls.iter().enumerate() {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err(anyhow!("下载已取消"));
        }

        let mut resp = client_stream
            .get(url.clone())
            .header(REFERER, PLAY_ORIGIN)
            .send()
            .await?;

        if !resp.status().is_success() {
            return Err(anyhow!("下载请求失败：HTTP {} ({})", resp.status(), url));
        }

        let content_len = resp.content_length();
        let raw_name = resp
            .headers()
            .get(CONTENT_DISPOSITION)
            .and_then(|v| v.to_str().ok())
            .and_then(extract_filename_from_disposition)
            .or_else(|| {
                resp.url()
                    .path_segments()
                    .and_then(|segs| segs.last())
                    .filter(|s| !s.is_empty() && s.contains('.'))
                    .map(sanitize_filename)
            })
            .unwrap_or_else(|| {
                if total_parts > 1 {
                    format!("{}.part{:02}.bin", work_code, idx + 1)
                } else {
                    format!("{}.zip", work_code)
                }
            });

        let final_name = if !multi_part
            && !raw_name.to_ascii_uppercase().contains(&work_code)
        {
            format!("{}_{}", work_code, raw_name)
        } else {
            raw_name
        };

        let is_archive_ext = matches!(
            Path::new(&final_name)
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .as_deref(),
            Some("zip" | "cbz" | "7z" | "cb7")
        );
        let dest_dir = if multi_part || !is_archive_ext {
            fs::create_dir_all(&work_subdir)?;
            &work_subdir
        } else {
            &target_dir
        };
        let final_path = dest_dir.join(&final_name);
        let part_path = dest_dir.join(format!("{}.part", final_name));

        if let Some(st) = manager
            .update_task(&work_code, |s| {
                s.status = "downloading".to_string();
                s.current_file = Some(final_name.clone());
                s.part_index = idx + 1;
                s.total_parts = total_parts;
                s.total_bytes = if total_parts == 1 {
                    content_len
                } else {
                    content_len.map(|l| cumulative_downloaded + l)
                };
            })
            .await
        {
            emit(&st);
        }

        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut last_emit = Instant::now();
        let mut speed_window_start = Instant::now();
        let mut speed_window_bytes: u64 = 0;

        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err(anyhow!("下载已取消"));
            }
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    file.write_all(&chunk).await?;
                    let len = chunk.len() as u64;
                    cumulative_downloaded += len;
                    speed_window_bytes += len;

                    if last_emit.elapsed() >= Duration::from_millis(250) {
                        let elapsed = speed_window_start.elapsed().as_secs_f64();
                        let speed = if elapsed > 0.05 {
                            (speed_window_bytes as f64 / elapsed) as u64
                        } else {
                            0
                        };
                        if elapsed >= 1.0 {
                            speed_window_start = Instant::now();
                            speed_window_bytes = 0;
                        }
                        last_emit = Instant::now();
                        if let Some(st) = manager
                            .update_task(&work_code, |s| {
                                s.downloaded_bytes = cumulative_downloaded;
                                s.speed_bps = speed;
                            })
                            .await
                        {
                            emit(&st);
                        }
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    drop(file);
                    let _ = fs::remove_file(&part_path);
                    return Err(anyhow!("下载中断：{}", e));
                }
            }
        }

        file.flush().await?;
        drop(file);
        if final_path.exists() {
            let _ = fs::remove_file(&final_path);
        }
        fs::rename(&part_path, &final_path)?;
        saved_paths.push(final_path.to_string_lossy().to_string());
    }

    Ok(saved_paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_v4_purchased_works() {
        let sales_json = r#"[{"workno":"RJ01234567","sales_date":"2026-05-01T10:20:30Z"}]"#;
        let sales = parse_purchase_sales_json(sales_json).unwrap();
        let sales_map: HashMap<String, Option<String>> = sales.into_iter().collect();

        let works_json = r#"{
            "works": [{
                "workno": "RJ01234567",
                "name": { "ja_JP": "雨夜の音", "zh_CN": "雨夜之声" },
                "maker": { "id": "RG0001", "name": { "ja_JP": "音工房" } },
                "work_type": "SOU",
                "age": "r18",
                "images": {
                    "main": "//img.dlsite.jp/main.jpg",
                    "thumb": "//img.dlsite.jp/thumb.jpg"
                },
                "release_date": "2026-04-20T00:00:00Z",
                "pc_file_size": 102400,
                "tags": [
                    { "classification": "voice_by", "name": "花守ゆみ" },
                    { "classification": "genre", "name": "ASMR" }
                ]
            }]
        }"#;
        let items = parse_play_works_response(works_json, &sales_map, "zh_CN").unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].work_code, "RJ01234567");
        assert_eq!(items[0].title, "雨夜之声");
        assert_eq!(items[0].work_type, "audio");
        assert_eq!(items[0].age_rating, "r18");
        assert_eq!(items[0].purchased_at.as_deref(), Some("2026-05-01"));
        assert_eq!(items[0].cover_url.as_deref(), Some("https://img.dlsite.jp/main.jpg"));
        assert_eq!(items[0].cvs, vec!["花守ゆみ"]);
        assert_eq!(items[0].tags, vec!["ASMR"]);
    }

    #[test]
    fn parses_ziptree_with_audio_subtitle_and_scrambled_image() {
        let ziptree = serde_json::json!({
            "hash": "abc",
            "revision": "2",
            "playfile": {
                "h1": { "type": "audio", "length": 5000, "audio": { "optimized": { "name": "aud1.mp3", "length": 4000, "duration": 125.5 } } },
                "h2": { "type": "text", "length": 200, "text": { "optimized": { "name": "sub1.lrc", "length": 200 } } },
                "h3": { "type": "image", "length": 900, "image": { "optimized": { "name": "img1.webp", "length": 800, "crypt": true } } }
            },
            "tree": [
                {
                    "type": "folder",
                    "name": "Track",
                    "children": [
                        { "type": "file", "name": "01_intro.mp3", "hashname": "h1" },
                        { "type": "file", "name": "01_intro.zh-cn.lrc", "hashname": "h2" }
                    ]
                },
                { "type": "file", "name": "cover.webp", "hashname": "h3" }
            ]
        });

        let tree = parse_ziptree_value(
            "RJ01234567",
            &ziptree,
            "http://127.0.0.1:9999",
            "tok",
            &[],
        )
        .unwrap();
        assert!(tree.playable);
        let audio = tree.files.iter().find(|f| f.name == "01_intro.mp3").unwrap();
        let sub = tree.files.iter().find(|f| f.name == "01_intro.zh-cn.lrc").unwrap();
        let img = tree.files.iter().find(|f| f.name == "cover.webp").unwrap();
        assert_eq!(audio.matched_subtitle_id, Some(sub.id));
        assert!(audio.media_url.as_deref().unwrap().contains("/media/play/RJ01234567/aud1.mp3"));
        assert!(img.is_scrambled);
    }

    #[test]
    fn parses_split_download_links_and_content_disposition() {
        let base = Url::parse("https://www.dlsite.com/home/download/split/=/product_id/RJ123456.html").unwrap();
        let html = r#"
            <a href="/home/download/=/number/2/product_id/RJ123456.html">Part 2</a>
            <a href="/home/download/=/number/1/product_id/RJ123456.html">Part 1</a>
        "#;
        let parts = parse_split_links(&base, html);
        assert_eq!(parts.len(), 2);
        assert!(parts[0].path().contains("/number/1/"));
        assert!(parts[1].path().contains("/number/2/"));

        assert_eq!(
            extract_filename_from_disposition("attachment; filename*=UTF-8''RJ123456_%E9%9F%B3%E5%A3%B0.zip").as_deref(),
            Some("RJ123456_音声.zip")
        );
        assert_eq!(
            extract_filename_from_disposition("attachment; filename=\"test:bad.zip\"").as_deref(),
            Some("test_bad.zip")
        );
    }

    #[test]
    fn validates_proxy_mode_configs() {
        assert!(apply_proxy_config(Client::builder(), "system", "").is_ok());
        assert!(apply_proxy_config(Client::builder(), "direct", "").is_ok());
        assert!(apply_proxy_config(Client::builder(), "custom", "http://127.0.0.1:7890").is_ok());
        assert!(apply_proxy_config(Client::builder(), "custom", "socks5://127.0.0.1:7891").is_ok());
        assert!(apply_proxy_config(Client::builder(), "custom", "not a url").is_err());
    }
}
