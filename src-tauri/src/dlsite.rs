use crate::db::ScrapedMetadataUpdate;
use crate::models::AppSettings;
use anyhow::{anyhow, Context, Result};
use reqwest::Client;
use scraper::{Html, Selector};
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::time::Duration;

/// Apply unified proxy policy (`"system"` | `"direct"` | `"custom"`) to a reqwest ClientBuilder.
pub fn apply_proxy_config(
    builder: reqwest::ClientBuilder,
    proxy_mode: &str,
    proxy_url: &str,
) -> Result<reqwest::ClientBuilder> {
    match proxy_mode.trim() {
        "direct" => Ok(builder.no_proxy()),
        "custom" => {
            let trimmed = proxy_url.trim();
            if trimmed.is_empty() {
                Ok(builder.no_proxy())
            } else {
                let proxy = reqwest::Proxy::all(trimmed)
                    .with_context(|| format!("无效的代理地址: {}", trimmed))?;
                Ok(builder.no_proxy().proxy(proxy))
            }
        }
        _ => Ok(builder), // "system": uses reqwest's `system-proxy` (Windows registry + env vars)
    }
}

fn build_http_client(settings: &AppSettings) -> Result<Client> {
    let builder = Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(Duration::from_secs(20))
        .cookie_store(true);

    let builder = apply_proxy_config(builder, &settings.proxy_mode, &settings.proxy_url)?;
    Ok(builder.build()?)
}

fn normalize_dlsite_url(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.starts_with("//") {
        format!("https:{}", trimmed)
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.is_empty() {
        String::new()
    } else {
        format!("https://{}", trimmed.trim_start_matches('/'))
    }
}

fn map_dlsite_work_type(code: Option<&str>) -> Option<String> {
    match code? {
        "SOU" | "MUS" => Some("audio".to_string()),
        "MNG" | "ICG" | "ET3" | "KSV" | "NRE" | "COM" | "SCM" | "MAG" => Some("comic".to_string()),
        "RPG" | "ADV" | "SLN" | "ACT" | "ACN" | "QIZ" | "PZL" | "TBL" | "STG" | "DNV" | "TYP" | "ETC" => {
            Some("game".to_string())
        }
        _ => None,
    }
}

fn map_age_category(val: &Value) -> String {
    if let Some(n) = val.as_i64() {
        return match n {
            1 => "all".to_string(),
            2 => "r15".to_string(),
            3 => "r18".to_string(),
            _ => "unknown".to_string(),
        };
    }
    if let Some(s) = val.as_str() {
        let lower = s.to_lowercase();
        if lower.contains("18") || lower.contains("adult") || lower.contains("r-18") {
            return "r18".to_string();
        }
        if lower.contains("15") || lower.contains("r-15") {
            return "r15".to_string();
        }
        if lower.contains("all") || lower.contains("全") || lower.contains("general") {
            return "all".to_string();
        }
    }
    "unknown".to_string()
}

fn extract_creator_names(creaters: &Value, key: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(arr) = creaters.get(key).and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                let t = name.trim();
                if !t.is_empty() && !out.iter().any(|x| x == t) {
                    out.push(t.to_string());
                }
            }
        }
    }
    out
}

fn normalize_release_date(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    // Handles "2024-05-12 00:00:00", "2024/05/12", "2024年05月12日"
    let digits: Vec<&str> = s
        .split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .collect();
    if digits.len() >= 3 && digits[0].len() == 4 {
        let y = digits[0];
        let m: u32 = digits[1].parse().unwrap_or(1);
        let d: u32 = digits[2].parse().unwrap_or(1);
        return Some(format!("{}-{:02}-{:02}", y, m, d));
    }
    Some(s.to_string())
}

#[derive(Debug, Clone)]
pub struct ParsedDlsiteProduct {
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
    pub cover_url: Option<String>,
    pub sample_urls: Vec<String>,
    pub dlsite_rating: Option<f64>,
    pub dlsite_review_count: i64,
    pub cvs: Vec<String>,
    pub tags: Vec<String>,
    pub illustrators: Vec<String>,
    pub scenarios: Vec<String>,
}

/// Parse DLsite official `product.json` response body into normalized metadata.
pub fn parse_product_json(body: &str) -> Result<ParsedDlsiteProduct> {
    let root: Value = serde_json::from_str(body).context("Invalid JSON from DLsite API")?;
    let item = if let Some(arr) = root.as_array() {
        arr.first()
            .ok_or_else(|| anyhow!("Empty product array from DLsite API"))?
    } else if root.is_object() {
        &root
    } else {
        return Err(anyhow!("Unexpected DLsite JSON payload"));
    };

    let title = item
        .get("work_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("Missing work_name in DLsite response"))?;

    let dlsite_work_type = item
        .get("work_type")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let work_type_override = map_dlsite_work_type(dlsite_work_type.as_deref());

    let circle_name = item
        .get("maker_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let circle_id = item
        .get("maker_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let series_name = item
        .get("series_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let age_rating = item
        .get("age_category")
        .map(map_age_category)
        .filter(|s| s != "unknown")
        .or_else(|| item.get("age_category_string").map(map_age_category))
        .unwrap_or_else(|| "unknown".to_string());

    let release_date = normalize_release_date(
        item.get("regist_date")
            .and_then(|v| v.as_str())
            .or_else(|| item.get("release_date").and_then(|v| v.as_str())),
    );

    let description = item
        .get("intro_s")
        .and_then(|v| v.as_str())
        .or_else(|| item.get("summary").and_then(|v| v.as_str()))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let cover_url = item
        .get("image_main")
        .and_then(|v| v.get("url"))
        .and_then(|v| v.as_str())
        .map(normalize_dlsite_url)
        .filter(|s| !s.is_empty());

    let mut sample_urls = Vec::new();
    if let Some(arr) = item.get("image_samples").and_then(|v| v.as_array()) {
        for s in arr.iter().take(8) {
            if let Some(u) = s.get("url").and_then(|v| v.as_str()) {
                let norm = normalize_dlsite_url(u);
                if !norm.is_empty() {
                    sample_urls.push(norm);
                }
            }
        }
    }

    let dlsite_rating = item
        .get("rate_average_2dp")
        .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        .filter(|&r| r > 0.0);
    let dlsite_review_count = item
        .get("rate_count")
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        .unwrap_or(0);

    let creaters = item.get("creaters").unwrap_or(&Value::Null);
    let cvs = extract_creator_names(creaters, "voice_by");
    let illustrators = extract_creator_names(creaters, "illust_by");
    let scenarios = extract_creator_names(creaters, "scenario_by");

    let mut tags = Vec::new();
    if let Some(genres) = item.get("genres").and_then(|v| v.as_array()) {
        for g in genres {
            if let Some(name) = g.get("name").and_then(|v| v.as_str()) {
                let t = name.trim();
                if !t.is_empty() && !tags.iter().any(|x| x == t) {
                    tags.push(t.to_string());
                }
            }
        }
    }

    Ok(ParsedDlsiteProduct {
        title,
        original_title: None,
        dlsite_work_type,
        work_type_override,
        circle_name,
        circle_id,
        series_name,
        age_rating,
        release_date,
        description,
        cover_url,
        sample_urls,
        dlsite_rating,
        dlsite_review_count,
        cvs,
        tags,
        illustrators,
        scenarios,
    })
}

/// Fallback HTML parser for DLsite work detail page when JSON API is unavailable.
pub fn parse_work_html(html_str: &str) -> Result<ParsedDlsiteProduct> {
    let doc = Html::parse_document(html_str);
    let title_sel = Selector::parse("#work_name").unwrap();
    let title = doc
        .select(&title_sel)
        .next()
        .map(|el| el.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("Could not locate #work_name in DLsite HTML"))?;

    let maker_sel = Selector::parse("span.maker_name a").unwrap();
    let circle_name = doc
        .select(&maker_sel)
        .next()
        .map(|el| el.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty());

    let mut cvs = Vec::new();
    let mut illustrators = Vec::new();
    let mut scenarios = Vec::new();
    let mut tags = Vec::new();
    let mut release_date = None;
    let mut age_rating = "unknown".to_string();

    let row_sel = Selector::parse("#work_outline tr").unwrap();
    let th_sel = Selector::parse("th").unwrap();
    let td_sel = Selector::parse("td").unwrap();
    let a_sel = Selector::parse("a").unwrap();

    for row in doc.select(&row_sel) {
        let th = row
            .select(&th_sel)
            .next()
            .map(|e| e.text().collect::<String>().trim().to_string())
            .unwrap_or_default();
        let Some(td) = row.select(&td_sel).next() else {
            continue;
        };
        let links: Vec<String> = td
            .select(&a_sel)
            .map(|a| a.text().collect::<String>().trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let td_text = td.text().collect::<String>().trim().to_string();

        if th.contains("声優") || th.contains("声优") || th.contains("Voice") {
            cvs.extend(links);
        } else if th.contains("イラスト") || th.contains("插画") || th.contains("Illust") {
            illustrators.extend(links);
        } else if th.contains("シナリオ") || th.contains("剧本") || th.contains("Scenario") {
            scenarios.extend(links);
        } else if th.contains("ジャンル") || th.contains("分类") || th.contains("Genre") {
            tags.extend(links);
        } else if th.contains("販売日") || th.contains("发售") || th.contains("Release") {
            release_date = normalize_release_date(Some(&td_text));
        } else if th.contains("年齢") || th.contains("年龄") || th.contains("Age") {
            age_rating = map_age_category(&Value::String(td_text));
        }
    }

    let desc_sel = Selector::parse("div.work_parts_container").unwrap();
    let description = doc
        .select(&desc_sel)
        .next()
        .map(|el| el.text().collect::<Vec<_>>().join(" ").trim().to_string())
        .filter(|s| !s.is_empty());

    let img_sel = Selector::parse("div.product-slider-data div").unwrap();
    let mut sample_urls: Vec<String> = doc
        .select(&img_sel)
        .filter_map(|el| el.value().attr("data-src"))
        .map(normalize_dlsite_url)
        .filter(|s| !s.is_empty())
        .collect();

    let cover_url = if !sample_urls.is_empty() {
        Some(sample_urls.remove(0))
    } else {
        let og_sel = Selector::parse("meta[property='og:image']").unwrap();
        doc.select(&og_sel)
            .next()
            .and_then(|el| el.value().attr("content"))
            .map(normalize_dlsite_url)
    };

    Ok(ParsedDlsiteProduct {
        title,
        original_title: None,
        dlsite_work_type: None,
        work_type_override: None,
        circle_name,
        circle_id: None,
        series_name: None,
        age_rating,
        release_date,
        description,
        cover_url,
        sample_urls,
        dlsite_rating: None,
        dlsite_review_count: 0,
        cvs,
        tags,
        illustrators,
        scenarios,
    })
}

async fn download_image(client: &Client, url: &str, dest_path: &Path) -> Result<String> {
    let resp = client
        .get(url)
        .header("Referer", "https://www.dlsite.com/")
        .send()
        .await?;
    if !resp.status().is_success() {
        return Err(anyhow!("Image download HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await?;
    if bytes.is_empty() {
        return Err(anyhow!("Empty image payload"));
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(dest_path, &bytes)?;
    Ok(dest_path.to_string_lossy().to_string())
}

pub async fn fetch_dlsite_metadata(
    work_code: &str,
    settings: &AppSettings,
    covers_dir: &Path,
) -> Result<ScrapedMetadataUpdate> {
    let code = work_code.trim().to_uppercase();
    let client = build_http_client(settings)?;
    let locale = if settings.dlsite_locale.trim().is_empty() {
        "zh_CN"
    } else {
        settings.dlsite_locale.trim()
    };

    let sites: &[&str] = if code.starts_with("BJ") {
        &["books", "maniax", "home"]
    } else if code.starts_with("VJ") {
        &["pro", "soft", "maniax", "home"]
    } else {
        &["maniax", "home", "girls", "bl"]
    };

    let mut parsed: Option<ParsedDlsiteProduct> = None;
    let mut last_err = String::new();

    // 1. Try DLsite official product.json API
    for site in sites {
        let url = format!(
            "https://www.dlsite.com/{}/api/=/product.json?workno={}&locale={}",
            site, code, locale
        );
        match client
            .get(&url)
            .header("Accept", "application/json")
            .header("Cookie", format!("locale={}; adultchecked=1", locale))
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(body) = resp.text().await {
                    match parse_product_json(&body) {
                        Ok(p) => {
                            parsed = Some(p);
                            break;
                        }
                        Err(e) => last_err = e.to_string(),
                    }
                }
            }
            Ok(resp) => {
                last_err = format!("HTTP {} from {}", resp.status(), site);
            }
            Err(e) => {
                last_err = format!("网络请求失败 ({}): {}", site, e);
            }
        }
    }

    // 2. Fallback to HTML page scrape if JSON endpoint returned empty
    if parsed.is_none() {
        for site in sites.iter().take(2) {
            let url = format!(
                "https://www.dlsite.com/{}/work/=/product_id/{}.html?locale={}",
                site, code, locale
            );
            match client
                .get(&url)
                .header("Cookie", format!("locale={}; adultchecked=1", locale))
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(body) = resp.text().await {
                        if let Ok(p) = parse_work_html(&body) {
                            parsed = Some(p);
                            break;
                        }
                    }
                }
                Ok(resp) => last_err = format!("HTML HTTP {}", resp.status()),
                Err(e) => last_err = format!("HTML 请求失败: {}", e),
            }
        }
    }

    let product = parsed.ok_or_else(|| {
        anyhow!(
            "未能从 DLsite 获取 {} 的元数据（{}）。如需代理请在「设置」中配置 HTTP/SOCKS5 代理。",
            code,
            last_err
        )
    })?;

    // Download main cover locally for offline speed
    let mut local_cover = None;
    if let Some(cover_url) = &product.cover_url {
        let ext = cover_url
            .rsplit('.')
            .next()
            .filter(|e| matches!(e.to_lowercase().as_str(), "jpg" | "jpeg" | "png" | "webp"))
            .unwrap_or("jpg");
        let dest = covers_dir.join(format!("{}_main.{}", code, ext));
        if let Ok(saved) = download_image(&client, cover_url, &dest).await {
            local_cover = Some(saved);
        }
    }

    // Download up to 4 sample images locally
    let mut local_samples = Vec::new();
    for (idx, sample_url) in product.sample_urls.iter().take(4).enumerate() {
        let ext = sample_url
            .rsplit('.')
            .next()
            .filter(|e| matches!(e.to_lowercase().as_str(), "jpg" | "jpeg" | "png" | "webp"))
            .unwrap_or("jpg");
        let dest = covers_dir.join(format!("{}_sample_{}.{}", code, idx, ext));
        match download_image(&client, sample_url, &dest).await {
            Ok(saved) => local_samples.push(saved),
            Err(_) => local_samples.push(sample_url.clone()),
        }
    }

    Ok(ScrapedMetadataUpdate {
        title: product.title,
        original_title: product.original_title,
        dlsite_work_type: product.dlsite_work_type,
        work_type_override: product.work_type_override,
        circle_name: product.circle_name,
        circle_id: product.circle_id,
        series_name: product.series_name,
        age_rating: product.age_rating,
        release_date: product.release_date,
        description: product.description,
        cover_path: local_cover,
        sample_images: local_samples,
        dlsite_rating: product.dlsite_rating,
        dlsite_review_count: product.dlsite_review_count,
        cvs: product.cvs,
        tags: product.tags,
        illustrators: product.illustrators,
        scenarios: product.scenarios,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dlsite_product_json() {
        let sample = r#"[{
            "workno": "RJ01234567",
            "work_name": "雨夜の静かな耳かきASMR",
            "maker_id": "RG12345",
            "maker_name": "雨音工房",
            "work_type": "SOU",
            "age_category": 1,
            "regist_date": "2025-03-14 00:00:00",
            "intro_s": "雨の夜に寄り添うバイノーラル音声。",
            "rate_average_2dp": 4.92,
            "rate_count": 328,
            "image_main": { "url": "//img.dlsite.jp/modpub/images2/work/doujin/RJ01235000/RJ01234567_img_main.jpg" },
            "image_samples": [
                { "url": "//img.dlsite.jp/modpub/images2/work/doujin/RJ01235000/RJ01234567_img_smp1.jpg" }
            ],
            "creaters": {
                "voice_by": [{ "id": "1", "name": "花守ゆみ" }],
                "illust_by": [{ "id": "2", "name": "青葉" }],
                "scenario_by": [{ "id": "3", "name": "月見" }]
            },
            "genres": [
                { "id": "10", "name": "耳かき" },
                { "id": "11", "name": "バイノーラル" }
            ]
        }]"#;

        let parsed = parse_product_json(sample).unwrap();
        assert_eq!(parsed.title, "雨夜の静かな耳かきASMR");
        assert_eq!(parsed.circle_name.as_deref(), Some("雨音工房"));
        assert_eq!(parsed.work_type_override.as_deref(), Some("audio"));
        assert_eq!(parsed.age_rating, "all");
        assert_eq!(parsed.release_date.as_deref(), Some("2025-03-14"));
        assert_eq!(parsed.cvs, vec!["花守ゆみ"]);
        assert_eq!(parsed.tags, vec!["耳かき", "バイノーラル"]);
        assert_eq!(
            parsed.cover_url.as_deref(),
            Some("https://img.dlsite.jp/modpub/images2/work/doujin/RJ01235000/RJ01234567_img_main.jpg")
        );
    }
}
