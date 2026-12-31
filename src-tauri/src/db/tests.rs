use super::{
    Database, DlsitePurchaseInsert, ScannedFileInsert, ScannedWorkInsert, ScrapedMetadataUpdate,
};
use crate::models::{AppSettings, DlsitePurchaseQuery, WorkMetadataPatch, WorkQuery};
use rusqlite::params;
use std::collections::HashMap;
use tempfile::tempdir;

#[test]
fn unified_library_merges_and_enriches_local_and_cloud_purchases() {
    let tmp = tempdir().unwrap();
    let db = Database::open(&tmp.path().join("test.db")).unwrap();
    let root = db.add_library_root(&tmp.path().to_string_lossy(), Some("lib".into())).unwrap();

    // Insert unscraped local work RJ01112233 with intentionally doubled MP3+WAV duration
    let (work_id, _) = db
        .upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: Some("RJ01112233".into()),
            source_type: "dlsite".into(),
            title: "本地作品".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("RJ01112233").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 2,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 1200.0,
            total_size_bytes: 1000,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![
                ScannedFileInsert {
                    virtual_path: "WAV/01.wav".into(),
                    name: "01.wav".into(),
                    parent_path: "WAV".into(),
                    is_dir: false,
                    is_archive_container: false,
                    disk_path: Some("C:/dummy/01.wav".into()),
                    archive_path: None,
                    inner_path: None,
                    kind: "audio".into(),
                    size_bytes: 500,
                    duration_sec: Some(600.0),
                    audio_format: Some("WAV".into()),
                    sample_rate: None,
                    bitrate_kbps: None,
                },
                ScannedFileInsert {
                    virtual_path: "MP3/01.mp3".into(),
                    name: "01.mp3".into(),
                    parent_path: "MP3".into(),
                    is_dir: false,
                    is_archive_container: false,
                    disk_path: Some("C:/dummy/01.mp3".into()),
                    archive_path: None,
                    inner_path: None,
                    kind: "audio".into(),
                    size_bytes: 500,
                    duration_sec: Some(600.0),
                    audio_format: Some("MP3".into()),
                    sample_rate: None,
                    bitrate_kbps: None,
                },
            ],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();

    // Recalculate should fix 1200.0 -> 600.0
    db.recalculate_all_audio_durations().unwrap();
    let detail = db.get_work_detail(work_id, "http://127.0.0.1", "tok").unwrap();
    assert!((detail.summary.total_duration_sec - 600.0).abs() < 0.01);

    // Insert DLsite purchases: one matching RJ01112233 + one cloud-only RJ09998877
    db.replace_dlsite_purchases(&[
        DlsitePurchaseInsert {
            work_code: "RJ01112233".into(),
            title: "本地作品（云端标题）".into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: Some("测试社团A".into()),
            circle_id: None,
            age_rating: "r18".into(),
            cover_url: Some("https://img.example/a.jpg".into()),
            thumb_url: None,
            purchased_at: Some("2026-10-01".into()),
            release_date: None,
            updated_at: None,
            content_size_bytes: 2048,
            downloadable: true,
            cvs: vec!["声优甲".into()],
            tags: vec!["耳かき".into()],
        },
        DlsitePurchaseInsert {
            work_code: "RJ09998877".into(),
            title: "仅云端作品".into(),
            work_type: "audio".into(),
            dlsite_work_type: Some("SOU".into()),
            circle_name: Some("云端社团B".into()),
            circle_id: None,
            age_rating: "all".into(),
            cover_url: Some("https://img.example/b.jpg".into()),
            thumb_url: None,
            purchased_at: Some("2026-11-01".into()),
            release_date: None,
            updated_at: None,
            content_size_bytes: 4096,
            downloadable: true,
            cvs: vec!["声优乙".into()],
            tags: vec!["睡眠".into(), "耳かき".into()],
        },
    ])
    .unwrap();

    // Unified list should have exactly 2 items (deduplicated)
    let all = db.list_works(&WorkQuery::default(), "http://127.0.0.1", "tok").unwrap();
    assert_eq!(all.total, 2);

    let local_item = all.items.iter().find(|w| w.work_code.as_deref() == Some("RJ01112233")).unwrap();
    assert!(!local_item.is_cloud_only);
    assert_eq!(local_item.age_rating, "r18");
    assert_eq!(local_item.circle_name.as_deref(), Some("测试社团A"));
    assert_eq!(local_item.cvs, vec!["声优甲"]);
    assert_eq!(local_item.tags, vec!["耳かき"]);

    let cloud_item = all.items.iter().find(|w| w.work_code.as_deref() == Some("RJ09998877")).unwrap();
    assert!(cloud_item.is_cloud_only);
    assert!(cloud_item.id < 0);
    assert_eq!(cloud_item.age_rating, "all");
    assert_eq!(cloud_item.total_duration_sec, 0.0);

    // Tags facet must include both local-enriched and cloud-only tags
    let tags = db.list_tags().unwrap();
    let ear = tags.iter().find(|t| t.name == "耳かき").unwrap();
    assert_eq!(ear.count, 2);
    let sleep = tags.iter().find(|t| t.name == "睡眠").unwrap();
    assert_eq!(sleep.count, 1);

    // Filtering by cloud-only tag must return the cloud work
    let by_tag = db
        .list_works(
            &WorkQuery {
                tag: Some("睡眠".into()),
                ..Default::default()
            },
            "http://127.0.0.1",
            "tok",
        )
        .unwrap();
    assert_eq!(by_tag.total, 1);
    assert!(by_tag.items[0].is_cloud_only);

    // source_type filters
    let local_only = db
        .list_works(
            &WorkQuery {
                source_type: Some("local_only".into()),
                ..Default::default()
            },
            "http://127.0.0.1",
            "tok",
        )
        .unwrap();
    assert_eq!(local_only.total, 1);
    let cloud_only = db
        .list_works(
            &WorkQuery {
                source_type: Some("cloud_only".into()),
                ..Default::default()
            },
            "http://127.0.0.1",
            "tok",
        )
        .unwrap();
    assert_eq!(cloud_only.total, 1);

    // DLsite purchases list should include local_duration_sec = 600.0 for RJ01112233
    let dl_list = db.list_dlsite_purchases(&DlsitePurchaseQuery::default()).unwrap();
    let dl_local = dl_list.items.iter().find(|p| p.work_code == "RJ01112233").unwrap();
    assert!((dl_local.local_duration_sec - 600.0).abs() < 0.01);
    assert!(!dl_local.local_is_archive);
}

fn sample_meta(title: &str, tags: Vec<&str>) -> ScrapedMetadataUpdate {
    ScrapedMetadataUpdate {
        title: title.into(),
        original_title: None,
        dlsite_work_type: Some("SOU".into()),
        work_type_override: Some("audio".into()),
        circle_name: Some("获取社团".into()),
        circle_id: Some("RG100".into()),
        series_name: Some("测试系列".into()),
        age_rating: "r18".into(),
        release_date: Some("2026-05-01".into()),
        description: Some("作品详细简介".into()),
        cover_path: None,
        sample_images: vec!["https://img.example/s1.jpg".into()],
        dlsite_rating: Some(4.85),
        dlsite_review_count: 120,
        cvs: vec!["声优X".into()],
        tags: tags.into_iter().map(String::from).collect(),
        illustrators: vec!["画师A".into()],
        scenarios: vec!["剧本B".into()],
    }
}

#[test]
fn title_lock_protects_local_and_cloud_titles_and_restores() {
    let tmp = tempdir().unwrap();
    let db = Database::open(&tmp.path().join("lock.db")).unwrap();
    let root = db
        .add_library_root(&tmp.path().to_string_lossy(), Some("lib".into()))
        .unwrap();

    let (work_id, _) = db
        .upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: Some("RJ100001".into()),
            source_type: "dlsite".into(),
            title: "原始本地标题".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("RJ100001").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 1,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 120.0,
            total_size_bytes: 100,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();

    // Unchanged patch.title (e.g. saving workCode/notes from full form) must NOT lock title
    db.update_work_metadata(
        work_id,
        &WorkMetadataPatch {
            title: Some("原始本地标题".into()),
            work_code: Some("RJ100001".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let d0 = db.get_work_detail(work_id, "", "tok").unwrap();
    assert_eq!(d0.summary.title, "原始本地标题");
    assert!(!d0.summary.title_locked);

    // Manual edit via update_work_metadata locks title & preserves original_title
    db.update_work_metadata(
        work_id,
        &WorkMetadataPatch {
            title: Some("我的自定义标题".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let d1 = db.get_work_detail(work_id, "", "tok").unwrap();
    assert_eq!(d1.summary.title, "我的自定义标题");
    assert_eq!(d1.summary.original_title.as_deref(), Some("原始本地标题"));
    assert!(d1.summary.title_locked);

    // Scraping updates tags/description/rating etc., but MUST NOT overwrite locked title
    db.apply_scraped_metadata(work_id, &sample_meta("DLsite官方标题", vec!["标签1", "标签2"]))
        .unwrap();
    let d2 = db.get_work_detail(work_id, "", "tok").unwrap();
    assert_eq!(d2.summary.title, "我的自定义标题");
    assert_eq!(d2.summary.original_title.as_deref(), Some("原始本地标题"));
    assert!(d2.summary.title_locked);
    assert!(d2.summary.metadata_scraped);
    assert_eq!(d2.summary.tags, vec!["标签1", "标签2"]);
    assert_eq!(d2.description.as_deref(), Some("作品详细简介"));

    // Rescanning must also NOT overwrite locked title
    db.upsert_scanned_work(&ScannedWorkInsert {
        root_id: root.id,
        work_code: Some("RJ100001".into()),
        source_type: "dlsite".into(),
        title: "新扫描标题".into(),
        work_type: "audio".into(),
        source_path: tmp.path().join("RJ100001").to_string_lossy().to_string(),
        is_archive: false,
        archive_format: None,
        cover_path: None,
        has_subtitles: false,
        audio_count: 1,
        image_count: 0,
        pdf_count: 0,
        game_exe_count: 0,
        total_duration_sec: 120.0,
        total_size_bytes: 100,
        default_launch_target: None,
        inferred_circle: None,
        files: vec![],
        subtitle_matches: HashMap::new(),
    })
    .unwrap();
    assert_eq!(
        db.get_work_detail(work_id, "", "tok").unwrap().summary.title,
        "我的自定义标题"
    );

    // Restoring title unlocks and reverts to original_title
    db.update_work_title(work_id, None).unwrap();
    let d3 = db.get_work_detail(work_id, "", "tok").unwrap();
    assert_eq!(d3.summary.title, "原始本地标题");
    assert!(!d3.summary.title_locked);

    // Now scraping updates title normally when unlocked
    db.apply_scraped_metadata(work_id, &sample_meta("DLsite官方标题", vec!["标签3"]))
        .unwrap();
    let d4 = db.get_work_detail(work_id, "", "tok").unwrap();
    assert_eq!(d4.summary.title, "DLsite官方标题");
    assert!(!d4.summary.title_locked);

    // Cloud purchase title lock & restore
    db.replace_dlsite_purchases(&[DlsitePurchaseInsert {
        work_code: "RJ200002".into(),
        title: "Play原始标题".into(),
        work_type: "audio".into(),
        dlsite_work_type: Some("SOU".into()),
        circle_name: None,
        circle_id: None,
        age_rating: "all".into(),
        cover_url: None,
        thumb_url: None,
        purchased_at: Some("2026-01-01".into()),
        release_date: None,
        updated_at: None,
        content_size_bytes: 512,
        downloadable: true,
        cvs: vec![],
        tags: vec![],
    }])
    .unwrap();

    let locked_p = db
        .update_dlsite_purchase_title("RJ200002", Some("云端自定义标题"))
        .unwrap();
    assert_eq!(locked_p.title, "云端自定义标题");
    assert_eq!(locked_p.original_title.as_deref(), Some("Play原始标题"));
    assert!(locked_p.title_locked);

    // Applying scraped metadata enriches fields and keeps custom title displayed
    db.apply_scraped_purchase_metadata(
        "RJ200002",
        &sample_meta("DLsite云端官方名", vec!["ASMR", "治愈"]),
    )
    .unwrap();
    let fetched_p = db.get_dlsite_purchase("RJ200002").unwrap().unwrap();
    assert_eq!(fetched_p.title, "云端自定义标题");
    assert_eq!(fetched_p.original_title.as_deref(), Some("Play原始标题"));
    assert!(fetched_p.title_locked);
    assert!(fetched_p.metadata_fetched);
    assert_eq!(fetched_p.tags, vec!["ASMR", "治愈"]);
    assert_eq!(fetched_p.description.as_deref(), Some("作品详细简介"));
    assert_eq!(fetched_p.illustrators, vec!["画师A"]);
    assert_eq!(fetched_p.scenarios, vec!["剧本B"]);

    // Search finds cloud work by original_title
    let by_orig = db
        .list_dlsite_purchases(&DlsitePurchaseQuery {
            search: Some("Play原始标题".into()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(by_orig.total, 1);

    // Clearing custom title reveals scraped title
    let restored_p = db.update_dlsite_purchase_title("RJ200002", Some("")).unwrap();
    assert_eq!(restored_p.title, "DLsite云端官方名");
    assert!(!restored_p.title_locked);
}

#[test]
fn replace_dlsite_purchases_preserves_enriched_metadata_and_custom_title() {
    let tmp = tempdir().unwrap();
    let db = Database::open(&tmp.path().join("resync.db")).unwrap();

    let base_item = DlsitePurchaseInsert {
        work_code: "RJ300003".into(),
        title: "Play标题v1".into(),
        work_type: "audio".into(),
        dlsite_work_type: Some("SOU".into()),
        circle_name: Some("旧社团".into()),
        circle_id: None,
        age_rating: "unknown".into(),
        cover_url: Some("https://img.example/v1.jpg".into()),
        thumb_url: None,
        purchased_at: Some("2026-02-01".into()),
        release_date: None,
        updated_at: None,
        content_size_bytes: 1024,
        downloadable: true,
        cvs: vec![],
        tags: vec![],
    };
    db.replace_dlsite_purchases(&[base_item]).unwrap();
    db.update_dlsite_purchase_title("RJ300003", Some("手动命名")).unwrap();
    db.apply_scraped_purchase_metadata(
        "RJ300003",
        &sample_meta("DLsite完整标题", vec!["耳语", "催眠"]),
    )
    .unwrap();

    // Re-sync with sparse Play payload
    db.replace_dlsite_purchases(&[DlsitePurchaseInsert {
        work_code: "RJ300003".into(),
        title: "Play标题v2".into(),
        work_type: "audio".into(),
        dlsite_work_type: Some("SOU".into()),
        circle_name: None,
        circle_id: None,
        age_rating: "unknown".into(),
        cover_url: Some("https://img.example/v2.jpg".into()),
        thumb_url: None,
        purchased_at: Some("2026-02-01".into()),
        release_date: None,
        updated_at: Some("2026-03-01".into()),
        content_size_bytes: 2048,
        downloadable: true,
        cvs: vec![],
        tags: vec![],
    }])
    .unwrap();

    let p = db.get_dlsite_purchase("RJ300003").unwrap().unwrap();
    assert_eq!(p.title, "手动命名");
    assert!(p.title_locked);
    assert!(p.metadata_fetched);
    assert_eq!(p.original_title.as_deref(), Some("Play标题v1"));
    assert_eq!(p.tags, vec!["耳语", "催眠"]);
    assert_eq!(p.cvs, vec!["声优X"]);
    assert_eq!(p.description.as_deref(), Some("作品详细简介"));
    assert_eq!(p.dlsite_rating, Some(4.85));
    assert_eq!(p.dlsite_review_count, 120);
    assert_eq!(p.illustrators, vec!["画师A"]);
    assert_eq!(p.scenarios, vec!["剧本B"]);
    assert_eq!(p.cover_url.as_deref(), Some("https://img.example/v2.jpg"));
    assert_eq!(p.content_size_bytes, 2048);

    // Clearing custom title shows preserved DLsite title (not Play标题v2)
    let unlocked = db.update_dlsite_purchase_title("RJ300003", None).unwrap();
    assert_eq!(unlocked.title, "DLsite完整标题");
}

#[test]
fn unfetched_targets_and_counts_cover_local_and_cloud_deduplicated() {
    let tmp = tempdir().unwrap();
    let db = Database::open(&tmp.path().join("targets.db")).unwrap();
    let root = db
        .add_library_root(&tmp.path().to_string_lossy(), Some("lib".into()))
        .unwrap();

    // Local unscraped RJ400001
    let (local1, _) = db
        .upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: Some("rj400001".into()),
            source_type: "dlsite".into(),
            title: "本地未获取".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("RJ400001").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 1,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 10.0,
            total_size_bytes: 10,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();

    // Local scraped RJ400002
    let (local2, _) = db
        .upsert_scanned_work(&ScannedWorkInsert {
            root_id: root.id,
            work_code: Some("RJ400002".into()),
            source_type: "dlsite".into(),
            title: "本地已获取".into(),
            work_type: "audio".into(),
            source_path: tmp.path().join("RJ400002").to_string_lossy().to_string(),
            is_archive: false,
            archive_format: None,
            cover_path: None,
            has_subtitles: false,
            audio_count: 1,
            image_count: 0,
            pdf_count: 0,
            game_exe_count: 0,
            total_duration_sec: 10.0,
            total_size_bytes: 10,
            default_launch_target: None,
            inferred_circle: None,
            files: vec![],
            subtitle_matches: HashMap::new(),
        })
        .unwrap();
    db.apply_scraped_metadata(local2, &sample_meta("已获取", vec!["t"]))
        .unwrap();

    // Local without work_code (not eligible)
    db.upsert_scanned_work(&ScannedWorkInsert {
        root_id: root.id,
        work_code: None,
        source_type: "local".into(),
        title: "无编号作品".into(),
        work_type: "audio".into(),
        source_path: tmp.path().join("NOCODE").to_string_lossy().to_string(),
        is_archive: false,
        archive_format: None,
        cover_path: None,
        has_subtitles: false,
        audio_count: 1,
        image_count: 0,
        pdf_count: 0,
        game_exe_count: 0,
        total_duration_sec: 10.0,
        total_size_bytes: 10,
        default_launch_target: None,
        inferred_circle: None,
        files: vec![],
        subtitle_matches: HashMap::new(),
    })
    .unwrap();

    // Cloud purchases: RJ400001 (dup with local), RJ400003 (cloud unfetched), RJ400004 (cloud fetched)
    let mk = |code: &str, title: &str| DlsitePurchaseInsert {
        work_code: code.into(),
        title: title.into(),
        work_type: "audio".into(),
        dlsite_work_type: Some("SOU".into()),
        circle_name: None,
        circle_id: None,
        age_rating: "all".into(),
        cover_url: None,
        thumb_url: None,
        purchased_at: Some("2026-01-01".into()),
        release_date: None,
        updated_at: None,
        content_size_bytes: 10,
        downloadable: true,
        cvs: vec![],
        tags: vec![],
    };
    db.replace_dlsite_purchases(&[
        mk("RJ400001", "云端重复"),
        mk("RJ400003", "云端未获取"),
        mk("RJ400004", "云端已获取"),
    ])
    .unwrap();
    db.apply_scraped_purchase_metadata("RJ400004", &sample_meta("云端已获取详情", vec!["c1"]))
        .unwrap();

    let targets = db.list_unfetched_metadata_targets().unwrap();
    assert_eq!(targets.len(), 2);
    assert_eq!(targets[0].local_work_id, Some(local1));
    assert_eq!(targets[0].work_code, "RJ400001");
    assert_eq!(targets[1].local_work_id, None);
    assert_eq!(targets[1].work_code, "RJ400003");

    let (remaining, eligible) = db.get_metadata_fetch_counts().unwrap();
    assert_eq!(remaining, 2);
    assert_eq!(eligible, 4);

    // Unified library reflects metadata_fetched on cloud-only items & exposes cloud tags
    let unified = db.list_works(&WorkQuery::default(), "", "tok").unwrap();
    let c3 = unified
        .items
        .iter()
        .find(|w| w.work_code.as_deref() == Some("RJ400003"))
        .unwrap();
    assert!(!c3.metadata_scraped);
    let c4 = unified
        .items
        .iter()
        .find(|w| w.work_code.as_deref() == Some("RJ400004"))
        .unwrap();
    assert!(c4.metadata_scraped);
    assert_eq!(c4.dlsite_rating, Some(4.85));
    assert!(db.list_tags().unwrap().iter().any(|t| t.name == "c1"));
}

#[test]
fn app_settings_defaults_and_glass_mode_persistence() {
    let defaults = AppSettings::default();
    assert!(defaults.auto_scrape_on_scan);
    assert_eq!(defaults.glass_mode, "standard");

    let tmp = tempdir().unwrap();
    let db = Database::open(&tmp.path().join("settings.db")).unwrap();

    // Missing autoScrapeOnScan / glassMode keys in legacy app_settings JSON default properly
    {
        let conn = db.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)",
            params![r#"{"dlsiteLocale":"ja_JP","proxyUrl":"","scrapeDelayMs":500,"cacheMaxMb":256,"theme":"dark"}"#],
        )
        .unwrap();
    }
    let loaded = db.get_settings().unwrap();
    assert!(loaded.auto_scrape_on_scan);
    assert_eq!(loaded.glass_mode, "standard");

    // Saving persists glass_mode row under key 'glass_mode'
    let mut updated = loaded.clone();
    updated.glass_mode = "enhanced".into();
    updated.auto_scrape_on_scan = false;
    db.save_settings(&updated).unwrap();

    let reloaded = db.get_settings().unwrap();
    assert_eq!(reloaded.glass_mode, "enhanced");
    assert!(!reloaded.auto_scrape_on_scan);

    let raw_glass: String = db
        .conn
        .lock()
        .unwrap()
        .query_row(
            "SELECT value FROM settings WHERE key = 'glass_mode'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(raw_glass, "enhanced");
}
