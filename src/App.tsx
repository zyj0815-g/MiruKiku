import {
  Archive,
  Bookmark,
  Captions,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  FolderSync,
  HardDrive,
  Info,
  LayoutGrid,
  List,
  PanelLeftOpen,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, isTauriRuntime, listenTauriEvent } from './api/bridge';
import { getTrackKey } from './utils/trackKey';
import { AudioPlayerBar } from './components/AudioPlayerBar';
import {
  ComicReaderModal,
  type ReaderSession,
} from './components/ComicReaderModal';
import {
  ContextMenuProvider,
  useContextMenu,
  type ContextMenuItem,
} from './components/ContextMenu';
import { DlsitePurchasesView } from './components/DlsitePurchasesView';
import { FacetBrowserView } from './components/FacetBrowserView';
import { HomeView } from './components/HomeView';
import { LyricsDrawer } from './components/LyricsDrawer';
import { MetadataEditorModal } from './components/MetadataEditorModal';
import { SearchView } from './components/SearchView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar, type NavSection } from './components/Sidebar';
import { TextViewerModal } from './components/TextViewerModal';
import { WorkCard } from './components/WorkCard';
import { WindowControls } from './components/WindowControls';
import { WorkDetailView } from './components/WorkDetailView';
import { AudioPlayerProvider, useAudioPlayer } from './hooks/useAudioPlayer';
import type {
  AppSettings,
  Collection,
  DlsiteAccountStatus,
  DlsitePurchasedWork,
  DownloadTaskState,
  FacetItem,
  LibraryRoot,
  LibraryStats,
  MediaEntry,
  MetadataFetchProgress,
  TextPreview,
  WorkDetail,
  WorkQuery,
  WorkSummary,
} from './types';
import { DEFAULT_ACCENT_COLOR, applyAccentTheme } from './utils/accent';
import { dlsiteWorkUrl, getSiblingEntriesByKind } from './utils/format';
import {
  DEFAULT_GLOBAL_HOTKEYS,
  DEFAULT_SHORTCUTS,
  eventToShortcutCombo,
  resolveShortcuts,
} from './utils/shortcuts';

interface ToastMessage {
  id: number;
  text: string;
  kind: 'success' | 'error' | 'info';
}

type ViewMotion = 'down' | 'up' | 'forward' | 'back' | 'fade';

function getNavKey(nav: NavSection): string {
  switch (nav.type) {
    case 'workType':
      return `workType:${nav.workType}`;
    case 'collection':
      return `collection:${nav.collectionId}`;
    case 'facet':
      return `facet:${nav.facet}`;
    default:
      return nav.type;
  }
}

function getNavOrderIndex(nav: NavSection, collections: Collection[]): number {
  switch (nav.type) {
    case 'search':
      return 0;
    case 'home':
      return 1;
    case 'dlsitePurchases':
      return 2;
    case 'all':
      return 3;
    case 'favorites':
      return 4;
    case 'collection': {
      const idx = collections.findIndex((c) => c.id === nav.collectionId);
      return 5 + Math.max(0, idx);
    }
    case 'recent':
      return 100;
    case 'workType':
      return nav.workType === 'audio' ? 101 : nav.workType === 'comic' ? 102 : 103;
    case 'facet':
      return nav.facet === 'cv' ? 104 : nav.facet === 'circle' ? 105 : 106;
  }
}

function isWorksNav(nav: NavSection): boolean {
  return (
    nav.type !== 'home' &&
    nav.type !== 'search' &&
    nav.type !== 'facet' &&
    nav.type !== 'dlsitePurchases'
  );
}

function MiruKikuWorkspace() {
  const player = useAudioPlayer();
  const playingTrackKey = getTrackKey(player.currentTrack);
  const { openMenu } = useContextMenu();

  // Navigation & Filters — default landing view is Home ("主页")
  const [nav, setNav] = useState<NavSection>({ type: 'home' });
  const [selectedWorkId, setSelectedWorkId] = useState<number | null>(null);
  const [selectedWork, setSelectedWork] = useState<WorkDetail | null>(null);
  const [focusCloudWorkCode, setFocusCloudWorkCode] = useState<string | null>(null);
  const [homeRefreshSignal, setHomeRefreshSignal] = useState(0);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [search, setSearch] = useState('');
  const [dedicatedSearchQuery, setDedicatedSearchQuery] = useState('');
  const [dlsiteSearch, setDlsiteSearch] = useState('');
  const [facetSearch, setFacetSearch] = useState('');
  const [activeCv, setActiveCv] = useState<string | null>(null);
  const [activeCircle, setActiveCircle] = useState<string | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [ageFilter, setAgeFilter] = useState<string>('all_ages_filter');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [minRating, setMinRating] = useState<number>(0);
  const [onlySubtitled, setOnlySubtitled] = useState<boolean>(false);
  const [onlyArchive, setOnlyArchive] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<WorkQuery['sortBy']>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);

  // Data
  const [works, setWorks] = useState<WorkSummary[]>([]);
  const [totalWorks, setTotalWorks] = useState(0);
  const [favoritesCount, setFavoritesCount] = useState<number>(0);
  const [loadingWorks, setLoadingWorks] = useState(true);
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [cvs, setCvs] = useState<FacetItem[]>([]);
  const [circles, setCircles] = useState<FacetItem[]>([]);
  const [tags, setTags] = useState<FacetItem[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    dlsiteLocale: 'zh_CN',
    proxyMode: 'system',
    proxyUrl: '',
    scrapeDelayMs: 800,
    cacheMaxMb: 512,
    theme: 'system',
    glassMode: 'standard',
    accentColor: DEFAULT_ACCENT_COLOR,
    autoScrapeOnScan: true,
    downloadDir: '',
    shortcuts: { ...DEFAULT_SHORTCUTS },
    globalHotkeysEnabled: false,
    globalHotkeys: { ...DEFAULT_GLOBAL_HOTKEYS },
  });
  const [metadataProgress, setMetadataProgress] =
    useState<MetadataFetchProgress | null>(null);
  const [dlsiteAccount, setDlsiteAccount] = useState<DlsiteAccountStatus>({
    loggedIn: false,
    customerId: null,
    loggedInAt: null,
    purchaseCount: 0,
    lastSyncedAt: null,
    loginWindowOpen: false,
  });
  const [dlsiteDownloads, setDlsiteDownloads] = useState<
    Record<string, DownloadTaskState>
  >({});

  // Modals & Overlays
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'appearance' | 'media' | 'shortcuts'
  >('general');
  const [renamingTarget, setRenamingTarget] = useState<
    | {
        kind: 'local';
        workId: number;
        title: string;
        originalTitle?: string | null;
        titleLocked?: boolean;
      }
    | {
        kind: 'cloud';
        workCode: string;
        title: string;
        originalTitle?: string | null;
        titleLocked?: boolean;
      }
    | null
  >(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const [editingWork, setEditingWork] = useState<WorkDetail | null>(null);
  const [readerSession, setReaderSession] = useState<ReaderSession | null>(null);
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const openSettings = useCallback(
    (tab: 'general' | 'appearance' | 'media' | 'shortcuts' = 'general') => {
      setSettingsInitialTab(tab);
      setSettingsOpen(true);
    },
    [],
  );

  const pushToast = useCallback(
    (text: string, kind: 'success' | 'error' | 'info' = 'info') => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    [],
  );

  const bumpHome = useCallback(() => {
    setHomeRefreshSignal((n) => n + 1);
  }, []);

  // Sync theme ('system' | 'light' | 'dark') + dynamic WCAG accent color
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved: 'light' | 'dark' =
        settings.theme === 'system'
          ? mq.matches
            ? 'dark'
            : 'light'
          : settings.theme;
      document.documentElement.setAttribute('data-theme', resolved);
      applyAccentTheme(settings.accentColor, resolved);
    };
    apply();
    if (settings.theme === 'system') {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [settings.theme, settings.accentColor]);

  // Sync Liquid Glass intensity mode ('standard' | 'enhanced' | 'off')
  useEffect(() => {
    document.documentElement.dataset.glass = settings.glassMode || 'standard';
  }, [settings.glassMode]);

  // Mark desktop Tauri runtime so CSS applies borderless caption-button safe areas
  useEffect(() => {
    const isDesktop = isTauriRuntime();
    document.documentElement.classList.toggle('is-tauri-desktop', isDesktop);
    return () => {
      document.documentElement.classList.remove('is-tauri-desktop');
    };
  }, []);

  // Close filter popover on Escape
  useEffect(() => {
    if (!filterMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filterMenuOpen]);

  // Build WorkQuery from UI state
  const workQuery = useMemo<WorkQuery>(() => {
    const q: WorkQuery = {
      search: search.trim() || undefined,
      cv: activeCv || undefined,
      circle: activeCircle || undefined,
      tag: activeTag || undefined,
      progressStatus: statusFilter !== 'all' ? statusFilter : undefined,
      ageRating: ageFilter !== 'all_ages_filter' ? ageFilter : undefined,
      sourceType: sourceFilter !== 'all' ? sourceFilter : undefined,
      minRating: minRating > 0 ? minRating : undefined,
      hasSubtitles: onlySubtitled ? true : undefined,
      isArchive: onlyArchive ? true : undefined,
      sortBy,
      sortDir,
      limit: 300,
      offset: 0,
    };
    if (nav.type === 'workType') {
      q.workType = nav.workType;
    } else if (nav.type === 'collection') {
      q.collectionId = nav.collectionId;
    } else if (nav.type === 'recent') {
      q.onlyRecent = true;
      q.sortBy = 'last_played_at';
      q.sortDir = 'desc';
    } else if (nav.type === 'favorites') {
      q.minRating = 5;
      q.sortBy = 'created_at';
      q.sortDir = 'desc';
    }
    return q;
  }, [
    nav,
    search,
    activeCv,
    activeCircle,
    activeTag,
    statusFilter,
    ageFilter,
    sourceFilter,
    minRating,
    onlySubtitled,
    onlyArchive,
    sortBy,
    sortDir,
  ]);

  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const worksReqIdRef = useRef(0);
  const [loadedWorksKey, setLoadedWorksKey] = useState<string>('');
  const [showDelayedLoading, setShowDelayedLoading] = useState(false);

  const isLocalListView = !selectedWork && isWorksNav(nav);
  const currentNavKey = getNavKey(nav);
  const currentNavOrder = getNavOrderIndex(nav, collections);
  const isDetailView = Boolean(selectedWork);
  const isWorksRoute = !isDetailView && isWorksNav(nav);
  const targetRouteKey = isDetailView
    ? `detail:${selectedWork!.id}`
    : currentNavKey;

  const [routeMotion, setRouteMotion] = useState<{
    key: string;
    isDetail: boolean;
    order: number;
    motion: ViewMotion;
  }>({
    key: targetRouteKey,
    isDetail: isDetailView,
    order: currentNavOrder,
    motion: 'fade',
  });

  if (routeMotion.key !== targetRouteKey) {
    let nextMotion: ViewMotion = 'fade';
    if (!routeMotion.isDetail && isDetailView) {
      nextMotion = 'forward';
    } else if (routeMotion.isDetail && !isDetailView) {
      nextMotion = 'back';
    } else if (currentNavOrder > routeMotion.order) {
      nextMotion = 'down';
    } else if (currentNavOrder < routeMotion.order) {
      nextMotion = 'up';
    }
    setRouteMotion({
      key: targetRouteKey,
      isDetail: isDetailView,
      order: currentNavOrder,
      motion: nextMotion,
    });
  }
  const viewMotion = routeMotion.motion;

  useEffect(() => {
    if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0;
    }
  }, [targetRouteKey]);

  useEffect(() => {
    if (!loadingWorks) {
      setShowDelayedLoading(false);
      return;
    }
    const id = window.setTimeout(() => {
      setShowDelayedLoading(true);
    }, 180);
    return () => window.clearTimeout(id);
  }, [loadingWorks]);

  const refreshMetadataShell = useCallback(async () => {
    try {
      const [r, c, st, cvList, ciList, tgList, favResp] = await Promise.all([
        api.listLibraryRoots(),
        api.listCollections(),
        api.getLibraryStats(),
        api.listCvs(),
        api.listCircles(),
        api.listTags(),
        api.listWorks({ minRating: 5, limit: 1 }).catch(() => ({ items: [], total: 0 })),
      ]);
      setRoots(r);
      setCollections(c);
      setStats(st);
      setCvs(cvList);
      setCircles(ciList);
      setTags(tgList);
      setFavoritesCount(favResp.total);
    } catch (e) {
      pushToast(`加载媒体库元数据失败：${String(e)}`, 'error');
    }
  }, [pushToast]);

  const refreshWorks = useCallback(async () => {
    const reqId = ++worksReqIdRef.current;
    const reqNavKey = currentNavKey;
    setLoadingWorks(true);
    try {
      const resp = await api.listWorks(workQuery);
      if (reqId !== worksReqIdRef.current) return;
      setWorks(resp.items);
      setTotalWorks(resp.total);
      setLoadedWorksKey(reqNavKey);
    } catch (e) {
      if (reqId !== worksReqIdRef.current) return;
      setLoadedWorksKey(reqNavKey);
      pushToast(`加载作品列表失败：${String(e)}`, 'error');
    } finally {
      if (reqId === worksReqIdRef.current) {
        setLoadingWorks(false);
      }
    }
  }, [workQuery, currentNavKey, pushToast]);

  const refreshSelectedWork = useCallback(async () => {
    if (!selectedWorkId) return;
    try {
      const detail = await api.getWorkDetail(selectedWorkId);
      setSelectedWork(detail);
    } catch (e) {
      pushToast(`加载作品详情失败：${String(e)}`, 'error');
      setSelectedWorkId(null);
      setSelectedWork(null);
    }
  }, [selectedWorkId, pushToast]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      refreshMetadataShell(),
      refreshWorks(),
      refreshSelectedWork(),
    ]);
    bumpHome();
  }, [refreshMetadataShell, refreshWorks, refreshSelectedWork, bumpHome]);

  // Initial load
  useEffect(() => {
    void api
      .getSettings()
      .then((s) =>
        setSettings({
          ...s,
          glassMode: s.glassMode || 'standard',
          accentColor: s.accentColor || DEFAULT_ACCENT_COLOR,
        }),
      )
      .catch(() => {});
    void api
      .getMetadataFetchProgress()
      .then((p) => {
        setMetadataProgress(p);
        prevFetchRunningRef.current = p.running;
      })
      .catch(() => {});
    void api
      .dlsiteAccountStatus()
      .then((st) => setDlsiteAccount(st))
      .catch(() => {});
    void api
      .dlsiteListDownloads()
      .then((list) => {
        const map: Record<string, DownloadTaskState> = {};
        for (const item of list) map[item.workCode] = item;
        setDlsiteDownloads(map);
      })
      .catch(() => {});
    void refreshMetadataShell();
  }, [refreshMetadataShell]);

  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;
  const prevFetchRunningRef = useRef(false);
  const lastFetchRefreshCompletedRef = useRef(0);

  // Listen to native Tauri events for DLsite auth completion, download progress, & metadata fetch queue
  useEffect(() => {
    let unsubAuth: (() => void) | undefined;
    let unsubDl: (() => void) | undefined;
    let unsubMeta: (() => void) | undefined;

    void listenTauriEvent<DlsiteAccountStatus>(
      'dlsite:auth-updated',
      (status) => {
        setDlsiteAccount(status);
        if (status.loggedIn) {
          pushToast('DLsite 登录成功，可前往「DLsite 已购」同步作品', 'success');
        }
      },
    ).then((u) => {
      unsubAuth = u;
    });

    void listenTauriEvent<DownloadTaskState>(
      'dlsite:download-progress',
      (task) => {
        setDlsiteDownloads((prev) => ({ ...prev, [task.workCode]: task }));
        if (task.status === 'completed') {
          pushToast(`下载并入库完成：${task.workCode}`, 'success');
          void refreshMetadataShell();
          void refreshWorks();
          bumpHome();
        } else if (task.status === 'failed') {
          pushToast(
            `下载失败 ${task.workCode}：${task.error || '未知错误'}`,
            'error',
          );
        }
      },
    ).then((u) => {
      unsubDl = u;
    });

    void listenTauriEvent<MetadataFetchProgress>(
      'metadata:fetch-progress',
      (progress) => {
        setMetadataProgress(progress);
        const wasRunning = prevFetchRunningRef.current;
        prevFetchRunningRef.current = progress.running;

        if (progress.running) {
          if (progress.completed - lastFetchRefreshCompletedRef.current >= 5) {
            lastFetchRefreshCompletedRef.current = progress.completed;
            void refreshAllRef.current();
          }
        } else if (wasRunning) {
          lastFetchRefreshCompletedRef.current = 0;
          void refreshAllRef.current();
          if (progress.cancelled) {
            pushToast(
              `已停止获取 DLsite 资料（已完成 ${progress.completed}/${progress.total}，成功 ${progress.succeeded}）`,
              'info',
            );
          } else if (progress.total > 0) {
            pushToast(
              `DLsite 资料获取完成：成功 ${progress.succeeded}，失败 ${progress.failed}`,
              progress.failed > 0 && progress.succeeded === 0 ? 'error' : 'success',
            );
          }
        }
      },
    ).then((u) => {
      unsubMeta = u;
    });

    return () => {
      unsubAuth?.();
      unsubDl?.();
      unsubMeta?.();
    };
  }, [pushToast, refreshMetadataShell, refreshWorks, bumpHome]);

  const handleStartMetadataFetch = useCallback(async () => {
    try {
      const progress = await api.startMetadataFetchQueue(true);
      setMetadataProgress(progress);
      prevFetchRunningRef.current = progress.running;
      lastFetchRefreshCompletedRef.current = 0;
      if (progress.total > 0) {
        pushToast(`已启动获取 DLsite 资料（共 ${progress.total} 部作品）`, 'info');
      } else {
        pushToast('当前没有待获取资料的作品', 'info');
      }
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, [pushToast]);

  const handleCancelMetadataFetch = useCallback(async () => {
    try {
      const progress = await api.cancelMetadataFetchQueue();
      setMetadataProgress(progress);
      pushToast('正在取消 DLsite 资料获取队列...', 'info');
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, [pushToast]);

  const openRenameDialog = useCallback(
    (
      target: NonNullable<typeof renamingTarget>,
    ) => {
      setRenamingTarget(target);
      setRenameDraft(target.title);
    },
    [],
  );

  const handleSubmitRename = async (overrideNull = false) => {
    if (!renamingTarget) return;
    const nextValue = overrideNull ? null : renameDraft.trim();
    if (!overrideNull && !nextValue) {
      pushToast('标题不能为空', 'error');
      return;
    }
    setRenameSaving(true);
    try {
      if (renamingTarget.kind === 'local') {
        const updated = await api.updateWorkTitle(
          renamingTarget.workId,
          nextValue,
        );
        if (selectedWork?.id === updated.id) setSelectedWork(updated);
        player.updateWork(updated);
      } else {
        await api.updateDlsitePurchaseTitle(renamingTarget.workCode, nextValue);
      }
      await refreshAll();
      setRenamingTarget(null);
      pushToast(
        overrideNull
          ? '已恢复原标题'
          : '已更新标题并锁定（后续自动获取不会覆盖）',
        'success',
      );
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setRenameSaving(false);
    }
  };

  useEffect(() => {
    if (
      nav.type !== 'home' &&
      nav.type !== 'search' &&
      nav.type !== 'facet' &&
      nav.type !== 'dlsitePurchases'
    ) {
      void refreshWorks();
    }
  }, [nav, refreshWorks]);

  useEffect(() => {
    if (selectedWorkId !== null) {
      void refreshSelectedWork();
    } else {
      setSelectedWork(null);
      if (
        nav.type !== 'home' &&
        nav.type !== 'search' &&
        nav.type !== 'facet' &&
        nav.type !== 'dlsitePurchases'
      ) {
        void refreshWorks();
      }
    }
  }, [selectedWorkId, refreshSelectedWork, nav.type, refreshWorks]);

  useEffect(() => {
    if (playingTrackKey) {
      const id = window.setTimeout(() => {
        void refreshWorks();
        bumpHome();
      }, 450);
      return () => window.clearTimeout(id);
    }
  }, [playingTrackKey, refreshWorks, bumpHome]);

  const handleOpenWork = useCallback((work: WorkSummary) => {
    if (work.isCloudOnly && work.workCode) {
      setSelectedWorkId(null);
      setSelectedWork(null);
      setFocusCloudWorkCode(work.workCode);
      setNav({ type: 'dlsitePurchases' });
      return;
    }
    setSelectedWorkId(work.id);
  }, []);

  const handleOpenCloudWork = useCallback((workCode: string) => {
    setSelectedWorkId(null);
    setSelectedWork(null);
    setFocusCloudWorkCode(workCode);
    setNav({ type: 'dlsitePurchases' });
  }, []);

  const handleQuickAction = async (work: WorkSummary) => {
    if (work.isCloudOnly && work.workCode) {
      handleOpenWork(work);
      return;
    }
    try {
      const detail = await api.getWorkDetail(work.id);
      const audios = detail.files.filter((f) => !f.isDir && f.kind === 'audio');
      const pdfs = detail.files.filter((f) => !f.isDir && f.kind === 'pdf');
      const imgs = detail.files.filter((f) => !f.isDir && f.kind === 'image');

      if (work.workType === 'comic') {
        if (pdfs.length > 0) {
          setReaderSession({ mode: 'pdf', work: detail, pdfEntry: pdfs[0] });
          return;
        }
        if (imgs.length > 0) {
          setReaderSession({
            mode: 'images',
            work: detail,
            images: imgs,
            startIndex: 0,
          });
          return;
        }
      }

      if (audios.length > 0) {
        const resumeTrack =
          audios.find((f) => f.id === detail.lastTrackId) || audios[0];
        const queue = getSiblingEntriesByKind(
          detail.files,
          resumeTrack,
          'audio',
        );
        player.playTrack(
          detail,
          resumeTrack,
          queue,
          resumeTrack.id === detail.lastTrackId
            ? detail.lastPositionSec
            : resumeTrack.lastPosition,
        );
        return;
      }

      if (pdfs.length > 0) {
        setReaderSession({ mode: 'pdf', work: detail, pdfEntry: pdfs[0] });
        return;
      }
      if (imgs.length > 0) {
        setReaderSession({
          mode: 'images',
          work: detail,
          images: imgs,
          startIndex: 0,
        });
        return;
      }

      setSelectedWorkId(work.id);
      setSelectedWork(detail);
    } catch (e) {
      pushToast(String(e), 'error');
    }
  };

  // Idle floating capsule Play button resumes most recently played audio work
  const handleResumeLastAudio = useCallback(async () => {
    try {
      const recentResp = await api.listWorks({
        onlyRecent: true,
        workType: 'audio',
        sourceType: 'local_only',
        sortBy: 'last_played_at',
        sortDir: 'desc',
        limit: 1,
      });
      let target = recentResp.items[0];
      if (!target) {
        const anyAudio = await api.listWorks({
          workType: 'audio',
          sourceType: 'local_only',
          sortBy: 'created_at',
          sortDir: 'desc',
          limit: 1,
        });
        target = anyAudio.items[0];
      }
      if (!target) {
        pushToast('暂无可播放的音声作品，请先添加本地目录或登录 DLsite', 'info');
        return;
      }
      await handleQuickAction(target);
    } catch (e) {
      pushToast(`续播失败：${String(e)}`, 'error');
    }
  }, [pushToast]);

  const handleOpenTextViewer = async (entry: MediaEntry) => {
    try {
      const preview = await api.readTextFile(entry.id);
      setTextPreview(preview);
    } catch (e) {
      pushToast(`无法读取文本：${String(e)}`, 'error');
    }
  };

  const copyText = useCallback(
    (text: string, label: string) => {
      void navigator.clipboard?.writeText(text);
      pushToast(`已复制${label}`, 'success');
    },
    [pushToast],
  );

  const handleWorkContextMenu = useCallback(
    (e: React.MouseEvent, work: WorkSummary) => {
      const isCloud = Boolean(work.isCloudOnly);
      const isFav = work.userRating >= 5;
      const items: ContextMenuItem[] = [
        {
          id: 'play',
          label: isCloud
            ? '云端打开 / 播放'
            : work.workType === 'comic'
              ? '打开阅读器'
              : work.workType === 'game'
                ? '打开详情'
                : '立即播放',
          icon: <Play size={13} />,
          onSelect: () => void handleQuickAction(work),
        },
        {
          id: 'detail',
          label: '查看详情',
          icon: <Info size={13} />,
          onSelect: () => handleOpenWork(work),
        },
        {
          id: 'edit-title',
          label: '编辑标题',
          icon: <Pencil size={13} />,
          onSelect: () => {
            if (isCloud && work.workCode) {
              openRenameDialog({
                kind: 'cloud',
                workCode: work.workCode,
                title: work.title,
                originalTitle: work.originalTitle,
                titleLocked: work.titleLocked,
              });
            } else {
              openRenameDialog({
                kind: 'local',
                workId: work.id,
                title: work.title,
                originalTitle: work.originalTitle,
                titleLocked: work.titleLocked,
              });
            }
          },
        },
      ];

      if (!isCloud) {
        items.push({
          id: 'fav',
          label: isFav ? '取消喜爱作品' : '加入喜爱作品',
          icon: <Star size={13} fill={isFav ? 'currentColor' : 'none'} />,
          onSelect: () => {
            void api
              .updateWorkMetadata(work.id, { userRating: isFav ? 0 : 5 })
              .then((updated) => {
                if (selectedWork?.id === updated.id) setSelectedWork(updated);
                player.updateWork(updated);
                void refreshAll();
                pushToast(
                  isFav ? '已从「喜爱作品」移除' : '已加入「喜爱作品」',
                  'success',
                );
              })
              .catch((err) => pushToast(String(err), 'error'));
          },
        });

        if (collections.length > 0) {
          items.push({
            id: 'collections',
            label: '加入收藏夹',
            icon: <Bookmark size={13} />,
            submenu: collections.map((col) => {
              const inCol = work.collections.includes(col.id);
              return {
                id: `col-${col.id}`,
                label: col.name,
                checked: inCol,
                onSelect: () => {
                  void api
                    .toggleWorkInCollection(col.id, work.id, !inCol)
                    .then(() => {
                      void refreshAll();
                      pushToast(
                        inCol
                          ? `已移出「${col.name}」`
                          : `已加入「${col.name}」`,
                        'success',
                      );
                    })
                    .catch((err) => pushToast(String(err), 'error'));
                },
              };
            }),
          });
        }
      }

      items.push({ type: 'separator', id: 'sep-1' });

      if (isCloud && work.workCode) {
        items.push({
          id: 'dl',
          label: '下载到本地媒体库',
          icon: <Download size={13} />,
          onSelect: () => {
            void api
              .dlsiteStartDownload(
                work.workCode!,
                settings.downloadDir.trim() || undefined,
              )
              .then((task) => {
                setDlsiteDownloads((prev) => ({
                  ...prev,
                  [task.workCode]: task,
                }));
                pushToast(`已开始下载 ${task.workCode}`, 'success');
              })
              .catch((err) => pushToast(String(err), 'error'));
          },
        });
      }

      if (work.workCode) {
        items.push({
          id: 'scrape',
          label: '获取 DLsite 资料',
          icon: <CloudDownload size={13} />,
          onSelect: () => {
            const req = isCloud
              ? api.scrapeDlsitePurchaseMetadata(work.workCode!)
              : api.scrapeWorkMetadata(work.id, work.workCode!);
            void req
              .then((res) => {
                pushToast(res.message, res.success ? 'success' : 'error');
                if (res.success) void refreshAll();
              })
              .catch((err) => pushToast(String(err), 'error'));
          },
        });
      }

      if (!isCloud) {
        items.push({
          id: 'reveal',
          label: '在文件管理器中显示',
          icon: <FolderOpen size={13} />,
          onSelect: () => {
            void api
              .revealInFileManager(work.sourcePath)
              .catch((err) => pushToast(String(err), 'error'));
          },
        });
      }

      if (work.workCode) {
        items.push({
          id: 'open-dlsite',
          label: '打开 DLsite 商品原页',
          icon: <ExternalLink size={13} />,
          onSelect: () => void api.openExternalUrl(dlsiteWorkUrl(work.workCode!)),
        });
      }

      items.push({ type: 'separator', id: 'sep-2' });

      if (work.workCode) {
        items.push({
          id: 'copy-code',
          label: `复制编号 (${work.workCode})`,
          icon: <Copy size={13} />,
          onSelect: () => copyText(work.workCode!, '作品编号'),
        });
      }
      items.push({
        id: 'copy-title',
        label: '复制标题',
        icon: <Copy size={13} />,
        onSelect: () => copyText(work.title, '标题'),
      });

      if (!isCloud) {
        items.push(
          { type: 'separator', id: 'sep-3' },
          {
            id: 'delete',
            label: '从媒体库移除（不删原文件）',
            icon: <Trash2 size={13} />,
            danger: true,
            onSelect: () => {
              void api
                .deleteWork(work.id)
                .then(() => {
                  if (selectedWorkId === work.id) {
                    setSelectedWorkId(null);
                    setSelectedWork(null);
                  }
                  void refreshAll();
                  pushToast('已从媒体库移除记录', 'info');
                })
                .catch((err) => pushToast(String(err), 'error'));
            },
          },
        );
      }

      openMenu(e, items);
    },
    [
      collections,
      copyText,
      handleOpenWork,
      handleQuickAction,
      openMenu,
      openRenameDialog,
      player,
      pushToast,
      refreshAll,
      selectedWork?.id,
      selectedWorkId,
      settings.downloadDir,
    ],
  );

  const handlePurchaseContextMenu = useCallback(
    (e: React.MouseEvent, purchase: DlsitePurchasedWork) => {
      const items: ContextMenuItem[] = [
        {
          id: 'open-cloud',
          label: '打开云端文件清单',
          icon: <Cloud size={13} />,
          onSelect: () => handleOpenCloudWork(purchase.workCode),
        },
        {
          id: 'edit-title',
          label: '编辑标题',
          icon: <Pencil size={13} />,
          onSelect: () =>
            openRenameDialog({
              kind: 'cloud',
              workCode: purchase.workCode,
              title: purchase.title,
              originalTitle: purchase.originalTitle,
              titleLocked: purchase.titleLocked,
            }),
        },
        {
          id: 'scrape-cloud',
          label: '获取 DLsite 资料',
          icon: <CloudDownload size={13} />,
          onSelect: () => {
            void api
              .scrapeDlsitePurchaseMetadata(purchase.workCode)
              .then((res) => {
                pushToast(res.message, res.success ? 'success' : 'error');
                if (res.success) void refreshAll();
              })
              .catch((err) => pushToast(String(err), 'error'));
          },
        },
        purchase.localWorkId
          ? {
              id: 'open-local',
              label: '跳转本地作品',
              icon: <HardDrive size={13} />,
              onSelect: () => {
                setNav({ type: 'all' });
                setSelectedWorkId(purchase.localWorkId!);
              },
            }
          : {
              id: 'download',
              label: '下载到本地媒体库',
              icon: <Download size={13} />,
              onSelect: () => {
                void api
                  .dlsiteStartDownload(
                    purchase.workCode,
                    settings.downloadDir.trim() || undefined,
                  )
                  .then((task) => {
                    setDlsiteDownloads((prev) => ({
                      ...prev,
                      [task.workCode]: task,
                    }));
                    pushToast(`已开始下载 ${task.workCode}`, 'success');
                  })
                  .catch((err) => pushToast(String(err), 'error'));
              },
            },
        {
          id: 'play-win',
          label: '在 DLsite Play 窗口打开',
          icon: <ExternalLink size={13} />,
          onSelect: () => void api.dlsiteOpenPlayWindow(purchase.workCode),
        },
        {
          id: 'open-page',
          label: '打开商品原页',
          icon: <ExternalLink size={13} />,
          onSelect: () =>
            void api.openExternalUrl(dlsiteWorkUrl(purchase.workCode)),
        },
        { type: 'separator', id: 'sep' },
        {
          id: 'copy-code',
          label: `复制编号 (${purchase.workCode})`,
          icon: <Copy size={13} />,
          onSelect: () => copyText(purchase.workCode, '作品编号'),
        },
        {
          id: 'copy-title',
          label: '复制标题',
          icon: <Copy size={13} />,
          onSelect: () => copyText(purchase.title, '标题'),
        },
      ];
      openMenu(e, items);
    },
    [
      copyText,
      handleOpenCloudWork,
      openMenu,
      openRenameDialog,
      pushToast,
      refreshAll,
      settings.downloadDir,
    ],
  );

  // Sync playback state & progress to Windows 10/11 taskbar thumbnail toolbar + icon progress
  const lastTaskbarSyncRef = useRef<{
    hasTrack: boolean;
    isPlaying: boolean;
    trackKey: string | null;
    sentAt: number;
    ratio: number;
  }>({
    hasTrack: false,
    isPlaying: false,
    trackKey: null,
    sentAt: 0,
    ratio: 0,
  });

  useEffect(() => {
    const hasTrack = Boolean(player.currentTrack && player.work);
    const ratio =
      hasTrack && player.duration > 0
        ? Math.min(1, Math.max(0, player.currentTime / player.duration))
        : 0;
    const now = Date.now();
    const prev = lastTaskbarSyncRef.current;
    const trackKey = getTrackKey(player.currentTrack);
    const stateChanged =
      prev.hasTrack !== hasTrack ||
      prev.isPlaying !== player.isPlaying ||
      prev.trackKey !== trackKey;
    const ratioJumped = Math.abs(prev.ratio - ratio) >= 0.04;
    if (!stateChanged && !ratioJumped && now - prev.sentAt < 900) return;

    lastTaskbarSyncRef.current = {
      hasTrack,
      isPlaying: player.isPlaying,
      trackKey,
      sentAt: now,
      ratio,
    };
    void api.updateTaskbarPlayback({
      hasTrack,
      isPlaying: player.isPlaying,
      progressRatio: ratio,
      title:
        hasTrack && player.currentTrack
          ? player.currentTrack.name
          : null,
    });
  }, [
    player.currentTrack,
    player.work,
    player.isPlaying,
    player.currentTime,
    player.duration,
  ]);

  // Listen to native Windows taskbar thumbnail buttons & global hotkeys
  const nativeActionsRef = useRef({
    togglePlay: () => {},
    prev: () => {},
    next: () => {},
  });
  nativeActionsRef.current = {
    togglePlay: () => {
      if (player.currentTrack) player.togglePlay();
      else void handleResumeLastAudio();
    },
    prev: () => {
      if (player.currentTrack) player.playPrev();
    },
    next: () => {
      if (player.currentTrack) player.playNext();
    },
  };

  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | undefined;
    void listenTauriEvent<string>('player:native-action', (action) => {
      if (action === 'toggle_play') nativeActionsRef.current.togglePlay();
      else if (action === 'prev') nativeActionsRef.current.prev();
      else if (action === 'next') nativeActionsRef.current.next();
    }).then((u) => {
      if (disposed) {
        u();
      } else {
        unsub = u;
      }
    });
    return () => {
      disposed = true;
      unsub?.();
    };
  }, []);

  // Customizable In-App Keyboard Shortcuts
  const effectiveShortcuts = useMemo(
    () => resolveShortcuts(settings.shortcuts),
    [settings.shortcuts],
  );

  useEffect(() => {
    const anyModalOpen =
      settingsOpen ||
      Boolean(editingWork) ||
      Boolean(renamingTarget) ||
      Boolean(readerSession) ||
      Boolean(textPreview);

    const onKeyDown = (e: KeyboardEvent) => {
      if (anyModalOpen) return;
      const target = e.target;
      const isTyping =
        target instanceof HTMLElement &&
        Boolean(
          target.closest(
            'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
          ),
        );

      // Ctrl+, (or Cmd+,) opens Settings
      if (!isTyping && (e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        openSettings('general');
        return;
      }

      const combo = eventToShortcutCombo(e);
      if (!combo) return;

      // Always allow focusSearch shortcut (default Ctrl+K)
      if (effectiveShortcuts.focusSearch && combo === effectiveShortcuts.focusSearch) {
        e.preventDefault();
        setSelectedWorkId(null);
        setSelectedWork(null);
        setNav({ type: 'search' });
        window.setTimeout(() => {
          document.getElementById('dedicated-search-input')?.focus();
        }, 40);
        return;
      }

      if (isTyping) return;

      const match = (id: keyof typeof effectiveShortcuts) =>
        Boolean(effectiveShortcuts[id] && effectiveShortcuts[id] === combo);

      if (match('togglePlay')) {
        e.preventDefault();
        if (player.currentTrack) player.togglePlay();
        else void handleResumeLastAudio();
      } else if (match('prevTrack')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.playPrev();
      } else if (match('nextTrack')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.playNext();
      } else if (match('seekBack')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.skipBy(-10);
      } else if (match('seekForward')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.skipBy(10);
      } else if (match('volumeUp')) {
        e.preventDefault();
        if (player.muted) player.toggleMute();
        player.setVolume(Math.min(1.5, Number((player.volume + 0.05).toFixed(2))));
      } else if (match('volumeDown')) {
        e.preventDefault();
        player.setVolume(Math.max(0, Number((player.volume - 0.05).toFixed(2))));
      } else if (match('toggleMute')) {
        e.preventDefault();
        player.toggleMute();
      } else if (match('toggleNowPlaying')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.setDrawerOpen(!player.drawerOpen);
      } else if (match('toggleLyricsPanel')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        if (!player.drawerOpen) {
          player.openDrawer('lyrics');
        } else {
          player.setDrawerTab(player.drawerTab === 'lyrics' ? 'none' : 'lyrics');
        }
      } else if (match('toggleSidebar')) {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (match('abPointA')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.setAbPointA();
        pushToast('已设 A-B 循环起点 A', 'info');
      } else if (match('abPointB')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.setAbPointB();
        pushToast('已设 A-B 循环终点 B', 'info');
      } else if (match('abClear')) {
        if (!player.currentTrack) return;
        e.preventDefault();
        player.clearAbLoop();
        pushToast('已清除 A-B 循环', 'info');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    effectiveShortcuts,
    editingWork,
    handleResumeLastAudio,
    openSettings,
    player,
    pushToast,
    readerSession,
    renamingTarget,
    settingsOpen,
    textPreview,
  ]);

  const handleFilterByFacet = (
    facet: 'cv' | 'circle' | 'tag',
    value: string,
  ) => {
    setSelectedWorkId(null);
    setSelectedWork(null);
    setNav({ type: 'all' });
    setActiveCv(facet === 'cv' ? value : null);
    setActiveCircle(facet === 'circle' ? value : null);
    setActiveTag(facet === 'tag' ? value : null);
  };

  const handleToggleTheme = async () => {
    const nextTheme: AppSettings['theme'] =
      settings.theme === 'system'
        ? 'light'
        : settings.theme === 'light'
          ? 'dark'
          : 'system';
    const next: AppSettings = {
      ...settings,
      theme: nextTheme,
    };
    setSettings(next);
    await api.saveSettings(next).catch(() => {});
  };

  const handleCreateCollection = async (name: string) => {
    const palette = ['#0071e3', '#c83226', '#7c3aed', '#0f7b3f', '#e59300'];
    const color = palette[collections.length % palette.length];
    try {
      await api.createCollection(name, '', color);
      await refreshMetadataShell();
      pushToast(`已创建收藏夹「${name}」`, 'success');
    } catch (e) {
      pushToast(String(e), 'error');
    }
  };

  const handleDeleteCollection = async (id: number) => {
    try {
      await api.deleteCollection(id);
      if (nav.type === 'collection' && nav.collectionId === id) {
        setNav({ type: 'home' });
      }
      await refreshMetadataShell();
      pushToast('已删除收藏夹', 'info');
    } catch (e) {
      pushToast(String(e), 'error');
    }
  };

  const clearFacetFilters = () => {
    setActiveCv(null);
    setActiveCircle(null);
    setActiveTag(null);
    setStatusFilter('all');
    setAgeFilter('all_ages_filter');
    setSourceFilter('all');
    setMinRating(0);
    setOnlySubtitled(false);
    setOnlyArchive(false);
  };

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (activeCv) n++;
    if (activeCircle) n++;
    if (activeTag) n++;
    if (statusFilter !== 'all') n++;
    if (ageFilter !== 'all_ages_filter') n++;
    if (sourceFilter !== 'all') n++;
    if (minRating > 0) n++;
    if (onlySubtitled) n++;
    if (onlyArchive) n++;
    return n;
  }, [
    activeCv,
    activeCircle,
    activeTag,
    statusFilter,
    ageFilter,
    sourceFilter,
    minRating,
    onlySubtitled,
    onlyArchive,
  ]);

  const hasExtraFilters = activeFilterCount > 0;

  const sectionHeading = useMemo(() => {
    if (nav.type === 'home') return '主页';
    if (nav.type === 'search') return '搜索';
    if (nav.type === 'favorites') return '喜爱作品';
    if (nav.type === 'dlsitePurchases') return 'DLsite 已购';
    if (nav.type === 'facet') {
      if (nav.facet === 'cv') return '声优索引';
      if (nav.facet === 'circle') return '社团 / 制作方';
      return '标签分类';
    }
    if (nav.type === 'recent') return '最近播放';
    if (nav.type === 'workType') {
      if (nav.workType === 'audio') return '音声 / ASMR';
      if (nav.workType === 'comic') return '漫画 / CG / PDF';
      return '游戏 / 综合归档';
    }
    if (nav.type === 'collection') {
      return (
        collections.find((c) => c.id === nav.collectionId)?.name || '收藏夹'
      );
    }
    return '全部作品';
  }, [nav, collections]);

  const headingCount = useMemo(() => {
    if (selectedWork) return null;
    if (nav.type === 'home' || nav.type === 'search') return null;
    if (nav.type === 'dlsitePurchases') return dlsiteAccount.purchaseCount;
    if (nav.type === 'facet') {
      return nav.facet === 'cv'
        ? cvs.length
        : nav.facet === 'circle'
          ? circles.length
          : tags.length;
    }
    return totalWorks;
  }, [
    selectedWork,
    nav,
    dlsiteAccount.purchaseCount,
    cvs.length,
    circles.length,
    tags.length,
    totalWorks,
  ]);

  const activeSearchValue =
    nav.type === 'dlsitePurchases'
      ? dlsiteSearch
      : nav.type === 'facet'
        ? facetSearch
        : search;

  const activeSearchPlaceholder =
    nav.type === 'dlsitePurchases'
      ? '搜索已购 RJ/BJ/VJ 号、标题、社团、声优...'
      : nav.type === 'facet'
        ? '筛选当前索引名称...'
        : '搜索当前视图...';

  const handleSearchChange = (val: string) => {
    if (nav.type === 'dlsitePurchases') {
      setDlsiteSearch(val);
    } else if (nav.type === 'facet') {
      setFacetSearch(val);
    } else {
      setSearch(val);
      if (selectedWorkId !== null) {
        setSelectedWorkId(null);
        setSelectedWork(null);
      }
    }
  };

  const isMinimalHeader =
    !selectedWork && (nav.type === 'home' || nav.type === 'search');

  return (
    <div
      className={`app-shell has-capsule ${
        sidebarCollapsed ? 'sidebar-collapsed' : ''
      }`}
    >
      <WindowControls
        darkOverlay={player.drawerOpen || Boolean(readerSession)}
      />

      <Sidebar
        active={nav}
        stats={stats}
        collections={collections}
        dlsiteAccount={dlsiteAccount}
        theme={settings.theme}
        favoritesCount={favoritesCount}
        metadataProgress={metadataProgress}
        collapsed={sidebarCollapsed}
        onNavigate={(next) => {
          setNav(next);
          setSelectedWorkId(null);
          setSelectedWork(null);
          setFilterMenuOpen(false);
        }}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        onOpenMediaSettings={() => openSettings('media')}
        onOpenSettings={() => openSettings('general')}
        onToggleTheme={() => void handleToggleTheme()}
        onCreateCollection={handleCreateCollection}
        onDeleteCollection={handleDeleteCollection}
      />

      <main className="main-pane">
        {/* Minimalist Header on Home / Search (Screenshot 2), Context Header elsewhere */}
        {isMinimalHeader ? (
          <header
            key="minimal"
            className="minimal-header header-enter"
            data-tauri-drag-region
          >
            {sidebarCollapsed && (
              <button
                id="btn-reopen-sidebar"
                type="button"
                className="sidebar-reopen-btn"
                title="展开侧边栏"
                aria-label="展开侧边栏"
                onClick={() => setSidebarCollapsed(false)}
              >
                <PanelLeftOpen size={17} />
              </button>
            )}
            <h1
              key={sectionHeading}
              className="minimal-header-title header-title-swap"
              data-tauri-drag-region
            >
              {sectionHeading}
            </h1>
          </header>
        ) : (
          <header
            key="topbar"
            className="topbar header-enter"
            data-tauri-drag-region
          >
            <div className="topbar-leading" data-tauri-drag-region>
              {sidebarCollapsed && (
                <button
                  id="btn-reopen-sidebar"
                  type="button"
                  className="sidebar-reopen-inline"
                  title="展开侧边栏"
                  aria-label="展开侧边栏"
                  onClick={() => setSidebarCollapsed(false)}
                >
                  <PanelLeftOpen size={16} />
                </button>
              )}
              <div className="topbar-title-group" data-tauri-drag-region>
                <h1
                  key={selectedWork ? `w-${selectedWork.id}` : sectionHeading}
                  className="topbar-title header-title-swap"
                  data-tauri-drag-region
                >
                  {selectedWork ? selectedWork.title : sectionHeading}
                </h1>
                {headingCount !== null && (
                  <span className="topbar-count" data-tauri-drag-region>
                    {headingCount}
                  </span>
                )}
              </div>
            </div>

            {!selectedWork && (
              <div className="search-box">
                <Search size={14} />
                <input
                  id="global-search-input"
                  type="text"
                  className="search-input"
                  placeholder={activeSearchPlaceholder}
                  value={activeSearchValue}
                  onChange={(e) => handleSearchChange(e.target.value)}
                />
                {activeSearchValue && (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="清空搜索"
                    onClick={() => handleSearchChange('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            <div className="topbar-actions">
              {isLocalListView && (
                <>
                  <div className="popover-wrap">
                    <button
                      id="btn-topbar-filters"
                      type="button"
                      className={`btn ${
                        hasExtraFilters || filterMenuOpen ? 'chip active' : ''
                      }`}
                      title="筛选与排序"
                      onClick={() => setFilterMenuOpen((v) => !v)}
                    >
                      <SlidersHorizontal size={14} />
                      筛选排序
                      {activeFilterCount > 0 && (
                        <span className="toolbar-filter-dot">
                          {activeFilterCount}
                        </span>
                      )}
                    </button>

                    {filterMenuOpen && (
                      <div className="popover-menu filter-popover">
                        <div className="filter-popover-row">
                          <span className="filter-popover-label">排序方式</span>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <select
                              aria-label="排序方式"
                              className="select-control"
                              style={{ flex: 1 }}
                              value={sortBy}
                              onChange={(e) =>
                                setSortBy(e.target.value as WorkQuery['sortBy'])
                              }
                            >
                              <option value="created_at">入库时间</option>
                              <option value="release_date">发售日期</option>
                              <option value="last_played_at">最近播放</option>
                              <option value="user_rating">个人评分</option>
                              <option value="dlsite_rating">DLsite 评分</option>
                              <option value="work_code">
                                作品号 (RJ/BJ/VJ)
                              </option>
                              <option value="title">标题名称</option>
                              <option value="random">随机顺序</option>
                            </select>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                setSortDir((d) =>
                                  d === 'desc' ? 'asc' : 'desc',
                                )
                              }
                            >
                              {sortDir === 'desc' ? '降序' : '升序'}
                            </button>
                          </div>
                        </div>

                        <div className="filter-popover-row">
                          <span className="filter-popover-label">快捷标签</span>
                          <div
                            style={{
                              display: 'flex',
                              gap: '6px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <button
                              type="button"
                              className={`chip ${onlySubtitled ? 'active' : ''}`}
                              onClick={() => setOnlySubtitled((v) => !v)}
                            >
                              <Captions size={12} />
                              含字幕
                            </button>
                            <button
                              type="button"
                              className={`chip ${onlyArchive ? 'active' : ''}`}
                              onClick={() => setOnlyArchive((v) => !v)}
                            >
                              <Archive size={12} />
                              压缩包直读
                            </button>
                            <button
                              type="button"
                              className="chip"
                              onClick={() => {
                                setSortBy('random');
                                void refreshWorks();
                              }}
                            >
                              <Shuffle size={12} />
                              随机漫步
                            </button>
                          </div>
                        </div>

                        <div className="filter-popover-row">
                          <span className="filter-popover-label">进度状态</span>
                          <select
                            aria-label="进度状态"
                            className="select-control"
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                          >
                            <option value="all">全部</option>
                            <option value="unplayed">未开始</option>
                            <option value="in_progress">进行中</option>
                            <option value="completed">已完成</option>
                            <option value="on_hold">搁置中</option>
                            <option value="wishlist">想听 / 收藏</option>
                          </select>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: '8px',
                          }}
                        >
                          <div className="filter-popover-row">
                            <span className="filter-popover-label">最低评分</span>
                            <select
                              aria-label="最低评分"
                              className="select-control"
                              value={minRating}
                              onChange={(e) =>
                                setMinRating(Number(e.target.value))
                              }
                            >
                              <option value={0}>全部</option>
                              <option value={5}>5 星 (喜爱)</option>
                              <option value={4}>4 星+</option>
                              <option value={3}>3 星+</option>
                            </select>
                          </div>
                          <div className="filter-popover-row">
                            <span className="filter-popover-label">年龄分级</span>
                            <select
                              aria-label="年龄分级"
                              className="select-control"
                              value={ageFilter}
                              onChange={(e) => setAgeFilter(e.target.value)}
                            >
                              <option value="all_ages_filter">全部</option>
                              <option value="all">全年龄</option>
                              <option value="r15">R-15</option>
                              <option value="r18">R-18</option>
                            </select>
                          </div>
                        </div>

                        <div className="filter-popover-row">
                          <span className="filter-popover-label">作品来源</span>
                          <select
                            aria-label="作品来源"
                            className="select-control"
                            value={sourceFilter}
                            onChange={(e) => setSourceFilter(e.target.value)}
                          >
                            <option value="all">全部（本地 + 云端）</option>
                            <option value="local_only">仅本地作品</option>
                            <option value="cloud_only">仅 DLsite 云端</option>
                            <option value="dlsite">仅 DLsite 编号作品</option>
                            <option value="local">仅纯本地无编号作品</option>
                          </select>
                        </div>

                        {hasExtraFilters && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={clearFacetFilters}
                          >
                            清除全部筛选
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div
                    className="segmented-control"
                    role="group"
                    aria-label="视图模式"
                  >
                    <button
                      type="button"
                      className={`segment-btn icon-only ${
                        viewMode === 'grid' ? 'active' : ''
                      }`}
                      title="海报网格视图"
                      aria-label="海报网格视图"
                      aria-pressed={viewMode === 'grid'}
                      onClick={() => setViewMode('grid')}
                    >
                      <LayoutGrid size={14} />
                    </button>
                    <button
                      type="button"
                      className={`segment-btn icon-only ${
                        viewMode === 'list' ? 'active' : ''
                      }`}
                      title="紧凑列表视图"
                      aria-label="紧凑列表视图"
                      aria-pressed={viewMode === 'list'}
                      onClick={() => setViewMode('list')}
                    >
                      <List size={14} />
                    </button>
                  </div>
                </>
              )}
            </div>
          </header>
        )}

        {/* Active filter chips (only rendered when filters are active on local list views) */}
        {isLocalListView && hasExtraFilters && (
          <div className="active-filters-strip">
            {activeCv && (
              <span className="chip active">
                声优：{activeCv}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除声优筛选"
                  onClick={() => setActiveCv(null)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {activeCircle && (
              <span className="chip active">
                社团：{activeCircle}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除社团筛选"
                  onClick={() => setActiveCircle(null)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {activeTag && (
              <span className="chip active">
                标签：{activeTag}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除标签筛选"
                  onClick={() => setActiveTag(null)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {onlySubtitled && (
              <span className="chip active">
                含字幕
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除含字幕筛选"
                  onClick={() => setOnlySubtitled(false)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {onlyArchive && (
              <span className="chip active">
                压缩包直读
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除压缩包直读筛选"
                  onClick={() => setOnlyArchive(false)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {statusFilter !== 'all' && (
              <span className="chip active">
                进度：{statusFilter}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除进度筛选"
                  onClick={() => setStatusFilter('all')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {minRating > 0 && (
              <span className="chip active">
                评分：{minRating}星+
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除评分筛选"
                  onClick={() => setMinRating(0)}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {ageFilter !== 'all_ages_filter' && (
              <span className="chip active">
                分级：{ageFilter}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除分级筛选"
                  onClick={() => setAgeFilter('all_ages_filter')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {sourceFilter !== 'all' && (
              <span className="chip active">
                来源：{sourceFilter === 'dlsite' ? 'DLsite' : '本地'}
                <button
                  type="button"
                  className="chip-dismiss"
                  aria-label="移除来源筛选"
                  onClick={() => setSourceFilter('all')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={clearFacetFilters}
            >
              清除全部
            </button>
          </div>
        )}

        {/* Main Scrollable Canvas */}
        <div ref={contentScrollRef} className="content-scroll">
          {isWorksRoute && loadedWorksKey !== currentNavKey ? (
            showDelayedLoading ? (
              <div className="empty-state">
                <p>正在加载媒体库...</p>
              </div>
            ) : null
          ) : (
            <div
              key={targetRouteKey}
              className={`view-stage motion-${viewMotion}`}
            >
              {selectedWork ? (
            <WorkDetailView
              key={selectedWork.id}
              work={selectedWork}
              collections={collections}
              playingFileId={player.currentTrack?.id ?? null}
              onBack={() => {
                setSelectedWorkId(null);
                setSelectedWork(null);
              }}
              onRefreshWork={refreshAll}
              onWorkUpdated={(updated) => {
                setSelectedWork(updated);
                player.updateWork(updated);
                void refreshWorks();
                void refreshMetadataShell();
                bumpHome();
              }}
              onWorkDeleted={() => {
                setSelectedWorkId(null);
                setSelectedWork(null);
                void refreshAll();
              }}
              onFilterByFacet={handleFilterByFacet}
              onPlayAudio={(w, track, q, pos) =>
                player.playTrack(w, track, q, pos)
              }
              onOpenImageReader={(w, images, startIndex) =>
                setReaderSession({
                  mode: 'images',
                  work: w,
                  images,
                  startIndex,
                })
              }
              onOpenPdfReader={(w, pdfEntry) =>
                setReaderSession({ mode: 'pdf', work: w, pdfEntry })
              }
              onOpenTextViewer={handleOpenTextViewer}
              onEditMetadata={() => setEditingWork(selectedWork)}
              onToast={pushToast}
            />
          ) : nav.type === 'home' ? (
            <HomeView
              stats={stats}
              rootsCount={roots.length}
              dlsiteAccount={dlsiteAccount}
              refreshSignal={homeRefreshSignal}
              onOpenWork={handleOpenWork}
              onOpenCloudWork={handleOpenCloudWork}
              onQuickAction={handleQuickAction}
              onWorkContextMenu={handleWorkContextMenu}
              onPurchaseContextMenu={handlePurchaseContextMenu}
              onNavigate={(next, extra) => {
                setSelectedWorkId(null);
                setSelectedWork(null);
                if (extra?.onlySubtitled) {
                  clearFacetFilters();
                  setOnlySubtitled(true);
                } else if (extra?.sortBy) {
                  setSortBy(extra.sortBy);
                }
                setNav(next);
              }}
              onOpenLibraryManager={() => openSettings('media')}
            />
          ) : nav.type === 'search' ? (
            <SearchView
              initialQuery={dedicatedSearchQuery}
              onQueryChange={setDedicatedSearchQuery}
              cvs={cvs}
              circles={circles}
              tags={tags}
              dlsiteAccount={dlsiteAccount}
              onOpenWork={handleOpenWork}
              onQuickAction={handleQuickAction}
              onWorkContextMenu={handleWorkContextMenu}
              onFilterByFacet={handleFilterByFacet}
              onNavigate={(next) => {
                setSelectedWorkId(null);
                setSelectedWork(null);
                setNav(next);
              }}
              onOpenDlsitePurchasesWithSearch={(q) => {
                setDlsiteSearch(q);
                setSelectedWorkId(null);
                setSelectedWork(null);
                setNav({ type: 'dlsitePurchases' });
              }}
            />
          ) : nav.type === 'dlsitePurchases' ? (
            <DlsitePurchasesView
              search={dlsiteSearch}
              account={dlsiteAccount}
              settings={settings}
              downloads={dlsiteDownloads}
              playingTrackKey={playingTrackKey}
              focusWorkCode={focusCloudWorkCode}
              refreshSignal={homeRefreshSignal}
              onConsumeFocusWorkCode={() => setFocusCloudWorkCode(null)}
              onLibraryChanged={refreshAll}
              onAccountChange={(nextAcc) => {
                setDlsiteAccount(nextAcc);
                bumpHome();
              }}
              onSettingsChange={async (next) => {
                const saved = await api.saveSettings(next);
                setSettings(saved);
              }}
              onOpenLocalWork={(workId) => {
                setNav({ type: 'all' });
                setSelectedWorkId(workId);
              }}
              onPlayAudio={(w, track, q, pos) =>
                player.playTrack(w, track, q, pos)
              }
              onOpenImageReader={(w, images, startIndex) =>
                setReaderSession({
                  mode: 'images',
                  work: w,
                  images,
                  startIndex,
                })
              }
              onOpenPdfReader={(w, pdfEntry) =>
                setReaderSession({ mode: 'pdf', work: w, pdfEntry })
              }
              onOpenTextViewer={(preview) => setTextPreview(preview)}
              onDownloadStarted={(task) =>
                setDlsiteDownloads((prev) => ({ ...prev, [task.workCode]: task }))
              }
              onToast={pushToast}
            />
          ) : nav.type === 'facet' ? (
            <FacetBrowserView
              facetType={nav.facet}
              search={facetSearch}
              items={
                nav.facet === 'cv'
                  ? cvs
                  : nav.facet === 'circle'
                    ? circles
                    : tags
              }
              onSelect={(value) => handleFilterByFacet(nav.facet, value)}
            />
          ) : showDelayedLoading && works.length === 0 ? (
            <div className="empty-state">
              <p>正在加载媒体库...</p>
            </div>
          ) : works.length === 0 ? (
            <div className="empty-state">
              <h3>
                {nav.type === 'favorites'
                  ? '还没有收藏喜爱作品'
                  : roots.length === 0
                    ? '欢迎使用 MiruKiku 見聴'
                    : '当前筛选条件下没有找到作品'}
              </h3>
              <p>
                {nav.type === 'favorites'
                  ? '在作品详情页评为 5 星，或在全屏沉浸播放页点击「★」即可置顶到这里。'
                  : roots.length === 0
                    ? '添加你的 DLsite 作品目录或本地音声 / 漫画 / 游戏文件夹即可自动索引。支持免解压直读 ZIP / CBZ / 7z 压缩包，以及按 RJ / BJ / VJ 编号获取 DLsite 资料。'
                    : '尝试清空搜索关键词、调整多维筛选条件，或前往「设置 → 媒体管理」重新扫描。'}
              </p>
              <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
                {nav.type !== 'favorites' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => openSettings('media')}
                  >
                    <FolderSync size={15} />
                    添加本地目录并扫描
                  </button>
                )}
                {hasExtraFilters && (
                  <button
                    type="button"
                    className="btn"
                    onClick={clearFacetFilters}
                  >
                    清除当前筛选
                  </button>
                )}
              </div>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="work-grid">
              {works.map((work) => (
                <WorkCard
                  key={`${work.isCloudOnly ? 'cloud' : 'local'}-${work.id}`}
                  work={work}
                  viewMode="grid"
                  onOpen={handleOpenWork}
                  onQuickAction={handleQuickAction}
                  onContextMenu={handleWorkContextMenu}
                />
              ))}
            </div>
          ) : (
            <div className="work-list">
              {works.map((work) => (
                <WorkCard
                  key={`${work.isCloudOnly ? 'cloud' : 'local'}-${work.id}`}
                  work={work}
                  viewMode="list"
                  onOpen={handleOpenWork}
                  onQuickAction={handleQuickAction}
                  onContextMenu={handleWorkContextMenu}
                />
              ))}
            </div>
          )}
            </div>
          )}
        </div>
      </main>

      {/* Full-Screen Now Playing + Progressive Depth-of-Field Lyrics */}
      <LyricsDrawer
        onWorkUpdated={(updated) => {
          if (selectedWork?.id === updated.id) {
            setSelectedWork(updated);
          }
          void refreshWorks();
          void refreshMetadataShell();
          bumpHome();
        }}
        onToast={pushToast}
      />

      {/* Always-Present Floating Frosted Liquid Glass Capsule Mini-Player (hidden while Now Playing is open) */}
      <AudioPlayerBar onIdlePlay={() => void handleResumeLastAudio()} />

      {/* Modals */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          roots={roots}
          dlsiteAccount={dlsiteAccount}
          metadataProgress={metadataProgress}
          initialTab={settingsInitialTab}
          onSave={async (next) => {
            const saved = await api.saveSettings(next);
            setSettings({
              ...saved,
              glassMode: saved.glassMode || 'standard',
              accentColor: saved.accentColor || DEFAULT_ACCENT_COLOR,
            });
            pushToast('偏好设置已保存', 'success');
          }}
          onClearCache={async () => {
            const freed = await api.clearVfsCache();
            return freed;
          }}
          onRefreshAll={refreshAll}
          onToast={pushToast}
          onNavigateToDlsite={() => {
            setSettingsOpen(false);
            setSelectedWorkId(null);
            setSelectedWork(null);
            setNav({ type: 'dlsitePurchases' });
          }}
          onStartMetadataFetch={handleStartMetadataFetch}
          onCancelMetadataFetch={handleCancelMetadataFetch}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {renamingTarget && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!renameSaving) setRenamingTarget(null);
          }}
        >
          <div
            className="modal-card"
            style={{ width: 'min(460px, 92vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>编辑标题</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon sm"
                disabled={renameSaving}
                onClick={() => setRenamingTarget(null)}
              >
                <X size={16} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSubmitRename(false);
              }}
            >
              <div className="modal-body" style={{ gap: '10px' }}>
                <input
                  type="text"
                  className="text-input"
                  value={renameDraft}
                  disabled={renameSaving}
                  autoFocus
                  aria-label="作品标题"
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      if (!renameSaving) setRenamingTarget(null);
                    }
                  }}
                />
                {(renamingTarget.titleLocked ||
                  (renamingTarget.originalTitle &&
                    renamingTarget.originalTitle !== renamingTarget.title)) && (
                  <div
                    style={{
                      fontSize: '12px',
                      color: 'var(--text-tertiary)',
                      lineHeight: 1.45,
                    }}
                  >
                    {renamingTarget.originalTitle &&
                    renamingTarget.originalTitle !== renamingTarget.title
                      ? `原标题：${renamingTarget.originalTitle}`
                      : '已自定义标题并锁定（后续自动获取不会覆盖）'}
                  </div>
                )}
              </div>
              <div
                className="modal-footer"
                style={{ justifyContent: 'space-between' }}
              >
                <div>
                  {renamingTarget.titleLocked && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={renameSaving}
                      onClick={() => void handleSubmitRename(true)}
                    >
                      <RotateCcw size={13} />
                      恢复原标题
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={renameSaving}
                    onClick={() => setRenamingTarget(null)}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={renameSaving || !renameDraft.trim()}
                  >
                    {renameSaving ? '保存中...' : '保存'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingWork && (
        <MetadataEditorModal
          work={editingWork}
          onSaved={(updated) => {
            setSelectedWork(updated);
            player.updateWork(updated);
            void refreshWorks();
            void refreshMetadataShell();
            bumpHome();
          }}
          onToast={pushToast}
          onClose={() => setEditingWork(null)}
        />
      )}

      {readerSession && (
        <ComicReaderModal
          session={readerSession}
          onClose={() => {
            setReaderSession(null);
            void refreshSelectedWork();
          }}
        />
      )}

      {textPreview && (
        <TextViewerModal
          preview={textPreview}
          onClose={() => setTextPreview(null)}
        />
      )}

      {/* Toast Stack */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ContextMenuProvider>
      <AudioPlayerProvider>
        <MiruKikuWorkspace />
      </AudioPlayerProvider>
    </ContextMenuProvider>
  );
}
