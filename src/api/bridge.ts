import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type {
  AppSettings,
  BatchMountSubtitleReport,
  BatchScrapeReport,
  Collection,
  DlsiteAccountStatus,
  DlsitePlayTreeResponse,
  DlsitePurchasedWork,
  DlsitePurchaseListResponse,
  DlsitePurchaseQuery,
  DlsiteSyncReport,
  DownloadTaskState,
  FacetItem,
  GlobalHotkeySyncResult,
  LibraryRoot,
  LibraryStats,
  MetadataFetchProgress,
  MountedSubtitle,
  ParsedSubtitle,
  ScanReport,
  ScrapeResult,
  TaskbarPlaybackState,
  TextPreview,
  TrackMatchInput,
  WorkDetail,
  WorkListResponse,
  WorkMetadataPatch,
  WorkQuery,
} from '../types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function callBackend<T>(
  cmd: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>(cmd, args);
  }
  const resp = await fetch(`/api/cmd/${cmd}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (!resp.ok) {
      throw new Error(text || `Command ${cmd} failed (${resp.status})`);
    }
    throw new Error(`Invalid JSON from ${cmd}`);
  }
  if (!resp.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Command ${cmd} failed (${resp.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function pickDirectoryPath(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: '选择 DLsite / 本地媒体库目录',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickImagePath(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    directory: false,
    multiple: false,
    title: '选择自定义封面图片',
    filters: [
      {
        name: '图片文件',
        extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'],
      },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSubtitlePath(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    directory: false,
    multiple: false,
    title: '加载外部字幕文件',
    filters: [
      {
        name: '字幕文件',
        extensions: ['lrc', 'vtt', 'srt', 'ass'],
      },
    ],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSubtitleFiles(): Promise<string[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  const selected = await openDialog({
    directory: false,
    multiple: true,
    title: '批量选择外部字幕文件',
    filters: [
      {
        name: '字幕文件',
        extensions: ['lrc', 'vtt', 'srt', 'ass'],
      },
    ],
  });
  if (Array.isArray(selected)) {
    return selected.filter((s): s is string => typeof s === 'string');
  }
  return typeof selected === 'string' ? [selected] : [];
}

export async function pickSubtitleFolder(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: '选择字幕文件夹（自动匹配音轨）',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const unlisten = await listen<T>(eventName, (event) => {
    handler(event.payload);
  });
  return unlisten;
}

export const api = {
  favoriteKeys: () => callBackend<string[]>('favorite_keys'),
  setFavorites: (keys: string[], favorite: boolean) =>
    callBackend<void>('set_favorites', { keys, favorite }),
  listLibraryRoots: () => callBackend<LibraryRoot[]>('list_library_roots'),

  addLibraryRoot: (path: string, name?: string) =>
    callBackend<LibraryRoot>('add_library_root', { path, name: name ?? null }),

  removeLibraryRoot: (rootId: number) =>
    callBackend<void>('remove_library_root', { rootId }),

  scanLibraryRoot: (rootId: number) =>
    callBackend<ScanReport>('scan_library_root', { rootId }),

  scanAllLibraries: () => callBackend<ScanReport[]>('scan_all_libraries'),

  listWorks: (query: WorkQuery) =>
    callBackend<WorkListResponse>('list_works', { query }),

  getWorkDetail: (workId: number) =>
    callBackend<WorkDetail>('get_work_detail', { workId }),

  updateWorkMetadata: (workId: number, patch: WorkMetadataPatch) =>
    callBackend<WorkDetail>('update_work_metadata', { workId, patch }),

  setWorkCoverFromFile: (workId: number, imagePath: string) =>
    callBackend<WorkDetail>('set_work_cover_from_file', { workId, imagePath }),

  setWorkCoverFromEntry: (workId: number, fileId: number) =>
    callBackend<WorkDetail>('set_work_cover_from_entry', { workId, fileId }),

  deleteWork: (workId: number) => callBackend<void>('delete_work', { workId }),

  scrapeWorkMetadata: (workId: number, overrideCode?: string) =>
    callBackend<ScrapeResult>('scrape_work_metadata', {
      workId,
      overrideCode: overrideCode ?? null,
    }),

  batchScrapeUnscraped: () =>
    callBackend<BatchScrapeReport>('batch_scrape_unscraped'),

  getMetadataFetchProgress: () =>
    callBackend<MetadataFetchProgress>('get_metadata_fetch_progress'),

  startMetadataFetchQueue: (forceManual = true) =>
    callBackend<MetadataFetchProgress>('start_metadata_fetch_queue', {
      forceManual,
    }),

  cancelMetadataFetchQueue: () =>
    callBackend<MetadataFetchProgress>('cancel_metadata_fetch_queue'),

  scrapeDlsitePurchaseMetadata: (workCode: string) =>
    callBackend<ScrapeResult>('scrape_dlsite_purchase_metadata', { workCode }),

  updateWorkTitle: (workId: number, title: string | null) =>
    callBackend<WorkDetail>('update_work_title', { workId, title }),

  updateDlsitePurchaseTitle: (workCode: string, title: string | null) =>
    callBackend<DlsitePurchasedWork>('update_dlsite_purchase_title', {
      workCode,
      title,
    }),

  getSubtitleCues: (fileId: number) =>
    callBackend<ParsedSubtitle>('get_subtitle_cues', { fileId }),

  parseExternalSubtitle: (filePath: string) =>
    callBackend<ParsedSubtitle>('parse_external_subtitle', { filePath }),

  readTextFile: (fileId: number) =>
    callBackend<TextPreview>('read_text_file', { fileId }),

  saveMediaProgress: (
    workId: number,
    fileId: number,
    position: number,
    incrementPlayCount = false,
  ) =>
    callBackend<void>('save_media_progress', {
      workId,
      fileId,
      position,
      incrementPlayCount,
    }),

  listCollections: () => callBackend<Collection[]>('list_collections'),

  createCollection: (name: string, description?: string, color?: string) =>
    callBackend<Collection>('create_collection', {
      name,
      description: description ?? null,
      color: color ?? null,
    }),

  deleteCollection: (collectionId: number) =>
    callBackend<void>('delete_collection', { collectionId }),

  toggleWorkInCollection: (
    collectionId: number,
    workId: number,
    inCollection: boolean,
  ) =>
    callBackend<void>('toggle_work_in_collection', {
      collectionId,
      workId,
      inCollection,
    }),

  listCvs: () => callBackend<FacetItem[]>('list_cvs'),
  listCircles: () => callBackend<FacetItem[]>('list_circles'),
  listTags: () => callBackend<FacetItem[]>('list_tags'),
  getLibraryStats: () => callBackend<LibraryStats>('get_library_stats'),

  getSettings: () => callBackend<AppSettings>('get_settings'),
  saveSettings: (settings: AppSettings) =>
    callBackend<AppSettings>('save_settings', { settings }),
  updateTaskbarPlayback: (state: TaskbarPlaybackState) => {
    if (!isTauriRuntime()) return Promise.resolve();
    return callBackend<void>('update_taskbar_playback', { state }).catch(() => {});
  },
  syncGlobalHotkeys: (enabled: boolean, hotkeys: Record<string, string>) => {
    if (!isTauriRuntime()) {
      return Promise.resolve<GlobalHotkeySyncResult>({
        registered: [],
        conflicts: [],
      });
    }
    return callBackend<GlobalHotkeySyncResult>('sync_global_hotkeys', {
      enabled,
      hotkeys,
    });
  },
  clearVfsCache: () => callBackend<number>('clear_vfs_cache'),

  revealInFileManager: (path: string) =>
    callBackend<void>('reveal_in_file_manager', { path }),

  launchWork: (workId: number, targetPath?: string) =>
    callBackend<string>('launch_work', {
      workId,
      targetPath: targetPath ?? null,
    }),

  openExternalUrl: async (url: string) => {
    if (isTauriRuntime()) {
      return callBackend<void>('open_external_url', { url });
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  },

  // --- DLsite Account, Purchases, Play & Downloads ---

  dlsiteAccountStatus: () =>
    callBackend<DlsiteAccountStatus>('dlsite_account_status'),

  dlsiteOpenLoginWindow: () => {
    if (!isTauriRuntime()) {
      return Promise.reject(
        new Error('内置登录窗口仅在桌面应用模式下可用，请使用手动粘贴 Cookie。'),
      );
    }
    return callBackend<DlsiteAccountStatus>('dlsite_open_login_window');
  },

  dlsiteCheckLoginWindow: () =>
    callBackend<DlsiteAccountStatus>('dlsite_check_login_window'),

  dlsiteImportCookieString: (cookieHeader: string) =>
    callBackend<DlsiteAccountStatus>('dlsite_import_cookie_string', {
      cookieHeader,
    }),

  dlsiteLogout: () => callBackend<DlsiteAccountStatus>('dlsite_logout'),

  dlsiteOpenPlayWindow: async (workCode: string) => {
    if (isTauriRuntime()) {
      return callBackend<void>('dlsite_open_play_window', { workCode });
    }
    window.open(
      `https://play.dlsite.com/work/${encodeURIComponent(workCode)}`,
      '_blank',
      'noopener,noreferrer',
    );
  },

  dlsiteSyncPurchases: () =>
    callBackend<DlsiteSyncReport>('dlsite_sync_purchases'),

  dlsiteListPurchases: (query: DlsitePurchaseQuery) =>
    callBackend<DlsitePurchaseListResponse>('dlsite_list_purchases', { query }),

  dlsiteGetPlayFiles: (workCode: string) =>
    callBackend<DlsitePlayTreeResponse>('dlsite_get_play_files', { workCode }),

  dlsiteGetPlaySubtitle: (
    workCode: string,
    optimizedName: string,
    fileName: string,
    revision?: string | null,
  ) =>
    callBackend<ParsedSubtitle>('dlsite_get_play_subtitle', {
      workCode,
      optimizedName,
      fileName,
      revision: revision ?? null,
    }),

  dlsiteReadPlayText: (
    workCode: string,
    optimizedName: string,
    fileName: string,
    revision?: string | null,
  ) =>
    callBackend<TextPreview>('dlsite_read_play_text', {
      workCode,
      optimizedName,
      fileName,
      revision: revision ?? null,
    }),

  dlsiteStartDownload: (workCode: string, targetDir?: string) =>
    callBackend<DownloadTaskState>('dlsite_start_download', {
      workCode,
      targetDir: targetDir ?? null,
    }),

  dlsiteCancelDownload: (workCode: string) =>
    callBackend<void>('dlsite_cancel_download', { workCode }),

  dlsiteListDownloads: () =>
    callBackend<DownloadTaskState[]>('dlsite_list_downloads'),

  // --- Persistent Subtitle Mounting ---

  mountSubtitleForTrack: (
    workKey: string,
    trackVpath: string,
    subtitlePath: string,
  ) =>
    callBackend<MountedSubtitle>('mount_subtitle_for_track', {
      workKey,
      trackVpath,
      subtitlePath,
    }),

  unmountSubtitleForTrack: (workKey: string, trackVpath: string) =>
    callBackend<void>('unmount_subtitle_for_track', { workKey, trackVpath }),

  listMountedSubtitles: (workKey: string) =>
    callBackend<MountedSubtitle[]>('list_mounted_subtitles', { workKey }),

  mountSubtitlesFromFolder: (
    workKey: string,
    folderPath: string,
    tracks: TrackMatchInput[],
  ) =>
    callBackend<BatchMountSubtitleReport>('mount_subtitles_from_folder', {
      workKey,
      folderPath,
      tracks,
    }),

  mountSubtitlesFromFiles: (
    workKey: string,
    filePaths: string[],
    tracks: TrackMatchInput[],
  ) =>
    callBackend<BatchMountSubtitleReport>('mount_subtitles_from_files', {
      workKey,
      filePaths,
      tracks,
    }),
};
