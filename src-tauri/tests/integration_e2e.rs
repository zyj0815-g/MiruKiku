use mirukiku_lib::db::Database;
use mirukiku_lib::dlsite_play::DlsitePlayCache;
use mirukiku_lib::media_server::spawn_embedded_media_server;
use mirukiku_lib::models::{WorkMetadataPatch, WorkQuery};
use mirukiku_lib::service::AppService;
use std::fs::{self, File};
use std::io::Write;
use std::sync::Arc;
use tempfile::tempdir;
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

fn make_minimal_wav(duration_ms: u32) -> Vec<u8> {
    let sample_rate: u32 = 8000;
    let num_samples = (sample_rate * duration_ms / 1000) as usize;
    let data_bytes = (num_samples * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // Mono
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for i in 0..num_samples {
        let sample = ((i as f32 * 0.1).sin() * 8000.0) as i16;
        buf.extend_from_slice(&sample.to_le_bytes());
    }
    buf
}

fn make_minimal_png() -> Vec<u8> {
    // Valid 1x1 PNG
    vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
        0x77, 0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8,
        0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00,
        0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ]
}

#[tokio::test]
async fn end_to_end_scan_archive_streaming_and_filtering() {
    let tmp = tempdir().unwrap();
    let lib_dir = tmp.path().join("library");
    let data_dir = tmp.path().join("data");
    let cache_dir = tmp.path().join("cache");
    fs::create_dir_all(&lib_dir).unwrap();

    // 1. Unpacked DLsite Audio work with matched LRC subtitle
    let audio_work = lib_dir.join("[RJ01234567] [雨音工房] 深夜雨声耳语");
    fs::create_dir_all(audio_work.join("SEあり")).unwrap();
    fs::write(audio_work.join("cover.png"), make_minimal_png()).unwrap();
    fs::write(
        audio_work.join("SEあり/01_intro.wav"),
        make_minimal_wav(1000),
    )
    .unwrap();
    fs::write(
        audio_work.join("SEあり/02_next.wav"),
        make_minimal_wav(1500),
    )
    .unwrap();
    fs::write(
        audio_work.join("SEあり/01_intro.lrc"),
        "[00:00.20]雨の音に耳を澄ませて\n[00:00.20]静静聆听雨声\n[00:00.70]おやすみ\n",
    )
    .unwrap();

    // 2. Unextracted ZIP DLsite Audio work (Stored WAV + Deflated VTT)
    let zip_work = lib_dir.join("RJ01998877_温泉双耳.zip");
    {
        let f = File::create(&zip_work).unwrap();
        let mut zw = zip::ZipWriter::new(f);
        zw.start_file(
            "tracks/track01.wav",
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )
        .unwrap();
        zw.write_all(&make_minimal_wav(500)).unwrap();
        zw.start_file(
            "tracks/track01.vtt",
            SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
        )
        .unwrap();
        zw.write_all(b"WEBVTT\n\n00:00.000 --> 00:00.400\nWelcome to Onsen\n")
            .unwrap();
        zw.start_file(
            "cover.png",
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )
        .unwrap();
        zw.write_all(&make_minimal_png()).unwrap();
        zw.finish().unwrap();
    }

    // 3. Unextracted 7z Comic work
    let comic_src = tmp.path().join("comic_build");
    fs::create_dir_all(&comic_src).unwrap();
    fs::write(comic_src.join("01_cover.png"), make_minimal_png()).unwrap();
    fs::write(comic_src.join("02_page.png"), make_minimal_png()).unwrap();
    fs::write(comic_src.join("03_page.png"), make_minimal_png()).unwrap();
    let sevenz_work = lib_dir.join("[BJ01556677] 天文台少女漫画.7z");
    sevenz_rust::compress_to_path(&comic_src, &sevenz_work).unwrap();

    // 4. Local non-DLsite Game folder with Shift_JIS readme
    let game_work = lib_dir.join("浮空时钟图书馆");
    fs::create_dir_all(&game_work).unwrap();
    fs::write(game_work.join("Game.exe"), b"MZdummy").unwrap();
    let (sjis_readme, _, _) = encoding_rs::SHIFT_JIS.encode("操作方法：方向キーで移動");
    fs::write(game_work.join("readme.txt"), &sjis_readme).unwrap();

    // Boot real DB + embedded HTTP Range media server
    let db = Arc::new(Database::open(&data_dir.join("mirukiku.db")).unwrap());
    let token = AppService::generate_token();
    let play_cache = Arc::new(DlsitePlayCache::new());
    let base_url = spawn_embedded_media_server(
        db.clone(),
        cache_dir.clone(),
        token.clone(),
        play_cache.clone(),
    )
    .await
    .unwrap();
    let svc = AppService::with_db(db, data_dir, cache_dir, base_url, token, play_cache).unwrap();

    // Add root & scan
    let root = svc
        .add_library_root(lib_dir.to_string_lossy().to_string(), Some("测试库".into()))
        .unwrap();
    let report = svc.scan_root(root.id).unwrap();
    assert_eq!(report.works_added, 4);
    assert!(report.archives_indexed >= 2);
    assert!(report.errors.is_empty());

    // Query all works
    let all = svc.list_works(WorkQuery::default()).unwrap();
    assert_eq!(all.total, 4);

    // Underscores and percent signs in a query must not act as wildcards.
    for (needle, count) in [("01_intro", 1), ("01%intro", 0), ("%", 0)] {
        let result = svc
            .list_works(WorkQuery {
                search: Some(needle.into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(result.total, count, "query {needle}");
    }
    let random_page = |offset| {
        svc.list_works(WorkQuery {
            sort_by: Some("random".into()),
            random_seed: Some(17),
            offset: Some(offset),
            limit: Some(2),
            ..Default::default()
        })
        .unwrap()
        .items
        .into_iter()
        .map(|w| w.id)
        .collect::<Vec<_>>()
    };
    assert_eq!(random_page(0), random_page(0));
    assert!(random_page(0).iter().all(|id| !random_page(2).contains(id)));

    // Filter archives only
    let archives_only = svc
        .list_works(WorkQuery {
            is_archive: Some(true),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(archives_only.total, 2);

    // Filter subtitled only
    let subtitled = svc
        .list_works(WorkQuery {
            has_subtitles: Some(true),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(subtitled.total, 2);

    // Verify ZIP audio track matched its VTT subtitle AND streams HTTP 206 Partial Content directly without extracting!
    let zip_summary = all
        .items
        .iter()
        .find(|w| w.work_code.as_deref() == Some("RJ01998877"))
        .unwrap();
    let zip_detail = svc.get_work_detail(zip_summary.id).unwrap();
    let wav_entry = zip_detail.files.iter().find(|f| f.kind == "audio").unwrap();
    assert!(wav_entry.matched_subtitle_id.is_some());

    let parsed_vtt = svc
        .get_subtitle_cues(wav_entry.matched_subtitle_id.unwrap())
        .unwrap();
    assert_eq!(parsed_vtt.format, "vtt");
    assert_eq!(parsed_vtt.cues[0].text, "Welcome to Onsen");

    // HTTP Range request against embedded Rust media server
    let client = reqwest::Client::new();
    let resp = client
        .get(wav_entry.media_url.as_ref().unwrap())
        .header("Range", "bytes=0-11")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
    let range_bytes = resp.bytes().await.unwrap();
    assert_eq!(&range_bytes[0..4], b"RIFF");
    assert_eq!(&range_bytes[8..12], b"WAVE");

    // Verify 7z comic image streams HTTP 200 PNG directly
    let comic_summary = all
        .items
        .iter()
        .find(|w| w.work_code.as_deref() == Some("BJ01556677"))
        .unwrap();
    assert_eq!(comic_summary.work_type, "comic");
    let comic_detail = svc.get_work_detail(comic_summary.id).unwrap();
    let page1 = comic_detail
        .files
        .iter()
        .find(|f| f.kind == "image")
        .unwrap();
    let img_resp = client
        .get(page1.media_url.as_ref().unwrap())
        .send()
        .await
        .unwrap();
    assert_eq!(img_resp.status(), reqwest::StatusCode::OK);
    let img_bytes = img_resp.bytes().await.unwrap();
    assert_eq!(&img_bytes[0..4], &[0x89, 0x50, 0x4E, 0x47]);

    // Verify Shift_JIS game readme decoding + manual metadata edit + collections + progress resume
    let game_summary = all.items.iter().find(|w| w.work_code.is_none()).unwrap();
    assert_eq!(game_summary.work_type, "game");
    assert_eq!(game_summary.source_type, "local");
    let game_detail = svc.get_work_detail(game_summary.id).unwrap();
    let readme = game_detail.files.iter().find(|f| f.kind == "text").unwrap();
    let preview = svc.read_text_file(readme.id).unwrap();
    assert!(preview.content.contains("操作方法"));

    // Edit metadata & test CV/Tag facet filtering
    svc.update_work_metadata(
        zip_summary.id,
        WorkMetadataPatch {
            cvs: Some(vec!["花守ゆみ".into()]),
            tags: Some(vec!["温泉".into(), "バイノーラル".into()]),
            user_rating: Some(5),
            notes: Some("100%_done!".into()),
            ..Default::default()
        },
    )
    .unwrap();

    let by_cv = svc
        .list_works(WorkQuery {
            cv: Some("花守ゆみ".into()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(by_cv.total, 1);

    for (needle, count) in [("100%_done!", 1), ("100%done!", 0), ("100_done!", 0)] {
        let found = svc
            .list_works(WorkQuery {
                search: Some(needle.into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(found.total, count);
    }

    // Collections & progress persistence across rescan
    let col = svc
        .create_collection("睡前必听".into(), None, None)
        .unwrap();
    svc.toggle_work_in_collection(col.id, zip_summary.id, true)
        .unwrap();
    svc.save_media_progress(zip_summary.id, wav_entry.id, 123.5, true)
        .unwrap();

    // Keep the real stream URLs captured by a two-track queue before the scan.
    let local = all
        .items
        .iter()
        .find(|w| w.work_code.as_deref() == Some("RJ01234567"))
        .unwrap();
    let queued = svc
        .get_work_detail(local.id)
        .unwrap()
        .files
        .into_iter()
        .filter(|f| f.kind == "audio")
        .collect::<Vec<_>>();
    assert_eq!(queued.len(), 2);
    svc.save_media_progress(local.id, queued[0].id, 0.5, true)
        .unwrap();
    fs::write(audio_work.join("SEあり/00_new.wav"), make_minimal_wav(750)).unwrap();

    // Rescan must preserve progress, rating, and collection membership!
    svc.scan_root(root.id).unwrap();
    let next = &queued[1];
    let response = client
        .get(next.media_url.as_ref().unwrap())
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), reqwest::StatusCode::OK);
    assert_eq!(
        response.bytes().await.unwrap().as_ref(),
        make_minimal_wav(1500)
    );
    svc.save_media_progress(local.id, next.id, 0.75, true)
        .unwrap();
    let resumed = svc.get_work_detail(local.id).unwrap();
    assert_eq!(resumed.summary.last_track_id, Some(next.id));
    assert_eq!(resumed.summary.last_position_sec, 0.75);
    assert_eq!(
        resumed.files.iter().filter(|f| f.kind == "audio").count(),
        3
    );
    let reloaded = svc.get_work_detail(zip_summary.id).unwrap();
    assert_eq!(reloaded.summary.user_rating, 5);
    assert!((reloaded.summary.last_position_sec - 123.5).abs() < 0.01);
    assert_eq!(reloaded.summary.collections, vec![col.id]);
    let reloaded_wav = reloaded.files.iter().find(|f| f.kind == "audio").unwrap();
    assert!((reloaded_wav.last_position - 123.5).abs() < 0.01);
    assert_eq!(reloaded_wav.id, wav_entry.id);
    assert_eq!(
        reloaded_wav.matched_subtitle_id,
        wav_entry.matched_subtitle_id
    );
    svc.save_media_progress(zip_summary.id, wav_entry.id, 126.0, false)
        .unwrap();
    let stream = client
        .get(wav_entry.media_url.as_ref().unwrap())
        .header("Range", "bytes=0-11")
        .send()
        .await
        .unwrap();
    assert_eq!(stream.status(), reqwest::StatusCode::PARTIAL_CONTENT);
}
