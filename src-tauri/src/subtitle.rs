use crate::models::{ParsedSubtitle, SubtitleCue};
use chardetng::EncodingDetector;
use encoding_rs::{Encoding, SHIFT_JIS, UTF_16BE, UTF_16LE, UTF_8};
use regex::Regex;
use std::sync::OnceLock;

/// Automatically detect encoding (handling UTF-8 BOM, UTF-16 BOM, Shift_JIS, GBK, EUC-JP)
/// and decode raw bytes into UTF-8 String along with the detected encoding label.
pub fn decode_text_auto(bytes: &[u8]) -> (String, String) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (cow, _, _) = UTF_8.decode(&bytes[3..]);
        return (cow.into_owned(), "UTF-8 (BOM)".to_string());
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (cow, _, _) = UTF_16LE.decode(&bytes[2..]);
        return (cow.into_owned(), "UTF-16LE".to_string());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (cow, _, _) = UTF_16BE.decode(&bytes[2..]);
        return (cow.into_owned(), "UTF-16BE".to_string());
    }

    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return (utf8.to_string(), "UTF-8".to_string());
    }

    let mut detector = EncodingDetector::new();
    detector.feed(bytes, true);
    let encoding: &'static Encoding = detector.guess(None, true);
    let (cow, _, had_errors) = encoding.decode(bytes);
    if !had_errors {
        return (cow.into_owned(), encoding.name().to_string());
    }

    // Fallback to Shift_JIS (extremely common in DLsite Japanese archives)
    let (sjis, _, _) = SHIFT_JIS.decode(bytes);
    (sjis.into_owned(), "Shift_JIS".to_string())
}

pub fn parse_subtitle(file_id: i64, file_name: &str, bytes: &[u8]) -> ParsedSubtitle {
    let (text, encoding) = decode_text_auto(bytes);
    let lower = file_name.to_lowercase();

    let (format, cues) = if lower.ends_with(".vtt") || text.trim_start().starts_with("WEBVTT") {
        ("vtt".to_string(), parse_vtt_or_srt(&text))
    } else if lower.ends_with(".srt") {
        ("srt".to_string(), parse_vtt_or_srt(&text))
    } else {
        let lrc_cues = parse_lrc(&text);
        if lrc_cues.is_empty() && text.contains("-->") {
            ("vtt".to_string(), parse_vtt_or_srt(&text))
        } else {
            ("lrc".to_string(), lrc_cues)
        }
    };

    ParsedSubtitle {
        file_id,
        file_name: file_name.to_string(),
        format,
        encoding,
        cues,
    }
}

fn lrc_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]").expect("valid lrc regex")
    })
}

fn offset_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^\[offset:\s*([+-]?\d+)\s*\]").expect("valid offset regex"))
}

fn parse_lrc(input: &str) -> Vec<SubtitleCue> {
    let re = lrc_tag_regex();
    let offset_re = offset_regex();
    let mut offset_sec: f64 = 0.0;
    let mut raw_entries: Vec<(f64, String)> = Vec::new();

    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(cap) = offset_re.captures(trimmed) {
            if let Ok(ms) = cap[1].parse::<f64>() {
                offset_sec = ms / 1000.0;
            }
            continue;
        }

        let mut timestamps = Vec::new();
        let mut last_end = 0;
        for cap in re.captures_iter(trimmed) {
            let m = cap.get(0).unwrap();
            let mins: f64 = cap[1].parse().unwrap_or(0.0);
            let secs: f64 = cap[2].parse().unwrap_or(0.0);
            let frac: f64 = match cap.get(3) {
                Some(f) => {
                    let s = f.as_str();
                    let val: f64 = s.parse().unwrap_or(0.0);
                    match s.len() {
                        1 => val / 10.0,
                        2 => val / 100.0,
                        _ => val / 1000.0,
                    }
                }
                None => 0.0,
            };
            timestamps.push((mins * 60.0 + secs + frac - offset_sec).max(0.0));
            last_end = m.end();
        }

        if timestamps.is_empty() {
            continue;
        }

        let lyric_text = trimmed[last_end..].trim().to_string();
        for ts in timestamps {
            raw_entries.push((ts, lyric_text.clone()));
        }
    }

    raw_entries.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

    // Merge identical-timestamp bilingual lines (very common in JP+CN translated LRC files!)
    let mut merged: Vec<(f64, String)> = Vec::new();
    for (ts, text) in raw_entries {
        if let Some(last) = merged.last_mut() {
            if (last.0 - ts).abs() < 0.02 {
                if !text.is_empty() {
                    if !last.1.is_empty() {
                        last.1.push('\n');
                    }
                    last.1.push_str(&text);
                }
                continue;
            }
        }
        merged.push((ts, text));
    }

    let mut cues = Vec::with_capacity(merged.len());
    for i in 0..merged.len() {
        let start_sec = merged[i].0;
        let end_sec = if i + 1 < merged.len() {
            merged[i + 1].0.max(start_sec + 0.5)
        } else {
            start_sec + 6.0
        };
        let text = merged[i].1.clone();
        if text.is_empty() && i + 1 < merged.len() {
            // Keep blank instrumental pause markers only if needed, or skip completely empty trailing cues
            continue;
        }
        cues.push(SubtitleCue {
            index: cues.len(),
            start_sec,
            end_sec,
            text,
        });
    }
    cues
}

fn cue_time_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{1,3})",
        )
        .expect("valid vtt/srt regex")
    })
}

fn html_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid html tag regex"))
}

fn parse_hms_ms(h: Option<&str>, m: &str, s: &str, ms: &str) -> f64 {
    let hours: f64 = h.and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let mins: f64 = m.parse().unwrap_or(0.0);
    let secs: f64 = s.parse().unwrap_or(0.0);
    let frac_val: f64 = ms.parse().unwrap_or(0.0);
    let frac = match ms.len() {
        1 => frac_val / 10.0,
        2 => frac_val / 100.0,
        _ => frac_val / 1000.0,
    };
    hours * 3600.0 + mins * 60.0 + secs + frac
}

fn parse_vtt_or_srt(input: &str) -> Vec<SubtitleCue> {
    let re = cue_time_regex();
    let tag_re = html_tag_regex();
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let blocks = normalized.split("\n\n");
    let mut cues = Vec::new();

    for block in blocks {
        let lines: Vec<&str> = block.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        if lines.is_empty() {
            continue;
        }
        let mut timing_idx = None;
        let mut start_sec = 0.0;
        let mut end_sec = 0.0;
        for (idx, line) in lines.iter().enumerate() {
            if let Some(cap) = re.captures(line) {
                start_sec = parse_hms_ms(
                    cap.get(1).map(|m| m.as_str()),
                    &cap[2],
                    &cap[3],
                    &cap[4],
                );
                end_sec = parse_hms_ms(
                    cap.get(5).map(|m| m.as_str()),
                    &cap[6],
                    &cap[7],
                    &cap[8],
                );
                timing_idx = Some(idx);
                break;
            }
        }
        if let Some(t_idx) = timing_idx {
            let text_lines = &lines[t_idx + 1..];
            if text_lines.is_empty() {
                continue;
            }
            let joined = text_lines.join("\n");
            let cleaned = tag_re.replace_all(&joined, "").trim().to_string();
            if !cleaned.is_empty() {
                cues.push(SubtitleCue {
                    index: cues.len(),
                    start_sec,
                    end_sec: end_sec.max(start_sec + 0.5),
                    text: cleaned,
                });
            }
        }
    }

    cues.sort_by(|a, b| {
        a.start_sec
            .partial_cmp(&b.start_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for (idx, cue) in cues.iter_mut().enumerate() {
        cue.index = idx;
    }
    cues
}

/// Normalize filename stem for smart audio <-> subtitle matching.
/// Strips audio/subtitle extensions, common language suffixes (.ja, .zh, .cn), and punctuation noise.
pub fn normalize_stem_for_match(filename: &str) -> String {
    let mut stem = filename.to_lowercase();
    for ext in [
        ".lrc", ".vtt", ".srt", ".ass", ".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus",
        ".wma", ".ja", ".jp", ".zh", ".cn", ".zh-cn", ".zh_cn", ".chs", ".cht", ".en",
    ] {
        while stem.ends_with(ext) {
            let new_len = stem.len() - ext.len();
            stem.truncate(new_len);
        }
    }
    stem.chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '_' | '-' | '.' | '　'))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bilingual_lrc_and_offset() {
        let sample = "[offset:0]\n[00:01.50]こんばんは\n[00:01.50]晚上好\n[00:05.25]雨の音、聞こえる？\n";
        let parsed = parse_subtitle(1, "track01.lrc", sample.as_bytes());
        assert_eq!(parsed.format, "lrc");
        assert_eq!(parsed.cues.len(), 2);
        assert_eq!(parsed.cues[0].text, "こんばんは\n晚上好");
        assert!((parsed.cues[0].start_sec - 1.5).abs() < 0.01);
        assert!((parsed.cues[0].end_sec - 5.25).abs() < 0.01);
    }

    #[test]
    fn parses_webvtt() {
        let sample = "WEBVTT\n\n00:00:02.000 --> 00:00:04.500\n<i>欢迎回来</i>\n\n00:05.000 --> 00:08.000\n今天辛苦了\n";
        let parsed = parse_subtitle(2, "track01.vtt", sample.as_bytes());
        assert_eq!(parsed.format, "vtt");
        assert_eq!(parsed.cues.len(), 2);
        assert_eq!(parsed.cues[0].text, "欢迎回来");
        assert!((parsed.cues[1].start_sec - 5.0).abs() < 0.01);
    }

    #[test]
    fn decodes_shift_jis_subtitle() {
        let text = "[00:01.00]おやすみなさい";
        let (encoded, _, _) = SHIFT_JIS.encode(text);
        let parsed = parse_subtitle(3, "sjis.lrc", &encoded);
        assert_eq!(parsed.cues.len(), 1);
        assert_eq!(parsed.cues[0].text, "おやすみなさい");
    }

    #[test]
    fn matches_audio_and_subtitle_stems() {
        assert_eq!(
            normalize_stem_for_match("01_雨夜耳语.flac"),
            normalize_stem_for_match("01_雨夜耳语.zh-cn.lrc")
        );
        assert_eq!(
            normalize_stem_for_match("Track 01 - Intro.mp3.vtt"),
            normalize_stem_for_match("Track 01 - Intro.wav")
        );
    }
}
