import {
  ArrowLeft,
  BookOpen,
  Captions,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderUp,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  LogIn,
  LogOut,
  Music,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Star,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  api,
  isTauriRuntime,
  pickDirectoryPath,
  pickSubtitleFiles,
  pickSubtitleFolder,
  pickSubtitlePath,
} from '../api/bridge';
import type {
  AppSettings,
  DlsiteAccountStatus,
  DlsitePlayTreeResponse,
  DlsitePurchasedWork,
  DlsitePurchaseQuery,
  DownloadTaskState,
  FileTreeNode,
  MediaEntry,
  TextPreview,
  WorkDetail,
  WorkSummary,
} from '../types';
import {
  ageRatingLabel,
  buildFileTree,
  dlsiteWorkUrl,
  formatBytes,
  formatDuration,
  getSiblingEntriesByKind,
  workTypeLabel,
} from '../utils/format';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from './Pagination';
import { WorkCard } from './WorkCard';
import { toVirtualWorkDetail } from '../utils/purchase';
import { useAlbum, audioVersions, preferredVersion } from '../hooks/album';
import { AlbumTracks } from './AlbumTracks';
import { FavoriteButton } from './LibraryUI';
import { Ellipsis } from 'lucide-react';
import { useContextMenu, type ContextMenuItem } from './ContextMenu';

interface DlsitePurchasesViewProps {
  search: string;
  onQuickAction: (work: WorkSummary) => void;
  onSelectPurchase: () => void;
  account: DlsiteAccountStatus;
  settings: AppSettings;
  downloads: Record<string, DownloadTaskState>;
  playingFileId: number | null;
  playingWorkCode?: string | null;
  focusWorkCode?: string | null;
  refreshSignal?: number;
  onConsumeFocusWorkCode?: () => void;
  onPurchaseContextMenu?: (
    e: React.MouseEvent,
    purchase: DlsitePurchasedWork,
  ) => void;
  onEditPurchaseTitle?: (purchase: DlsitePurchasedWork) => void;
  onLibraryChanged?: () => void | Promise<void>;
  onAccountChange: (status: DlsiteAccountStatus) => void;
  onSettingsChange: (next: AppSettings) => Promise<void>;
  onOpenLocalWork: (workId: number) => void;
  onPlayAudio: (
    work: WorkDetail,
    track: MediaEntry,
    queue: MediaEntry[],
    resumePosition?: number,
  ) => void;
  onOpenImageReader: (
    work: WorkDetail,
    images: MediaEntry[],
    startIndex: number,
  ) => void;
  onOpenPdfReader: (work: WorkDetail, pdfEntry: MediaEntry) => void;
  onOpenTextViewer: (preview: TextPreview) => void;
  onDownloadStarted: (task: DownloadTaskState) => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

function downloadStatusText(st: DownloadTaskState['status']): string {
  switch (st) {
    case 'queued':
      return '排队中';
    case 'resolving':
      return '解析链接';
    case 'downloading':
      return '下载中';
    case 'scanning':
      return '扫描入库';
    case 'completed':
      return '已完成';
    case 'cancelled':
      return '已取消';
    case 'failed':
      return '失败';
    default:
      return st;
  }
}

export function DlsitePurchasesView({
  search,
  onQuickAction,
  onSelectPurchase,
  account,
  settings,
  downloads,
  playingFileId,
  playingWorkCode,
  focusWorkCode,
  refreshSignal,
  onConsumeFocusWorkCode,
  onPurchaseContextMenu,
  onEditPurchaseTitle,
  onLibraryChanged,
  onAccountChange,
  onSettingsChange,
  onOpenLocalWork,
  onPlayAudio,
  onOpenImageReader,
  onOpenPdfReader,
  onOpenTextViewer,
  onDownloadStarted,
  onToast,
}: DlsitePurchasesViewProps) {
  const [workType, setWorkType] = useState('all');
  const { openMenu } = useContextMenu();
  const [localStatus, setLocalStatus] = useState<
    'all' | 'local' | 'cloud_only'
  >('all');
  const [sortBy, setSortBy] =
    useState<DlsitePurchaseQuery['sortBy']>('purchased_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [items, setItems] = useState<DlsitePurchasedWork[]>([]);
  const [total, setTotal] = useState(0);
  const [localCount, setLocalCount] = useState(0);
  const [cloudOnlyCount, setCloudOnlyCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    account.lastSyncedAt,
  );
  const [loadingList, setLoadingList] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Auth helpers
  const [showCookieImport, setShowCookieImport] = useState(false);
  const [cookieInput, setCookieInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Selected purchased work detail / cloud play tree
  const [selected, setSelected] = useState<DlsitePurchasedWork | null>(null);
  const [tab, setTab] = useState<'tracks' | 'files' | 'about'>('tracks');
  const [playTree, setPlayTree] = useState<DlsitePlayTreeResponse | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>(
    {},
  );
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [fetchingMetadata, setFetchingMetadata] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);

  const page = usePagination(
    JSON.stringify([search, workType, localStatus, sortBy, sortDir]),
    1000,
  );
  const { limit, offset, clamp } = page;
  const listRequest = useRef(0);
  const treeRequest = useRef(0);
  const activeCode = useRef<string | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const previousSearch = useRef(search);
  const listPosition = useRef<{ top: number; code: string } | null>(null);
  const closeDetail = useCallback(() => {
    treeRequest.current++;
    activeCode.current = null;
    setSelected(null);
    setEditingTitle(false);
    setPlayTree(null);
  }, []);

  useLayoutEffect(() => {
    if (previousSearch.current === search) return;
    previousSearch.current = search;
    listPosition.current = null;
    closeDetail();
  }, [search, closeDetail]);

  const detailCode = selected?.workCode;
  const positionedCode = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const pane = view.current?.closest('.content-scroll');
    if (!pane) return;
    if (detailCode && positionedCode.current !== detailCode) {
      pane.scrollTop = 0;
      view.current?.querySelector('button')?.focus({ preventScroll: true });
    } else if (!detailCode && !loadingList && listPosition.current) {
      const { top, code } = listPosition.current;
      pane.scrollTop = top;
      const target = Array.from(
        pane.querySelectorAll<HTMLElement>('[data-work-code]'),
      ).find((el) => el.dataset.workCode === code);
      target
        ?.querySelector<HTMLElement>('.card-detail-link')
        ?.focus({ preventScroll: true });
      listPosition.current = null;
    }
    positionedCode.current = detailCode;
  }, [detailCode, loadingList]);

  const [listError, setListError] = useState(false);
  const refreshList = useCallback(async () => {
    const request = ++listRequest.current;
    setLoadingList(true);
    try {
      const resp = await api.dlsiteListPurchases({
        search: search.trim() || undefined,
        workType: workType !== 'all' ? workType : undefined,
        localStatus,
        sortBy,
        sortDir,
        limit,
        offset,
      });
      if (request !== listRequest.current) return;
      clamp(resp.total);
      setListError(false);
      setItems(resp.items);
      setTotal(resp.total);
      setLocalCount(resp.localCount);
      setCloudOnlyCount(resp.cloudOnlyCount);
      setLastSyncedAt(resp.lastSyncedAt);
      setSelected((prev) =>
        prev
          ? (resp.items.find((item) => item.workCode === prev.workCode) ?? prev)
          : null,
      );
      return resp;
    } catch (e) {
      if (request !== listRequest.current) return;
      setItems([]);
      setTotal(0);
      setListError(true);
      onToast(`加载已购列表失败：${String(e)}`, 'error');
    } finally {
      if (request === listRequest.current) setLoadingList(false);
    }
  }, [
    search,
    workType,
    localStatus,
    sortBy,
    sortDir,
    onToast,
    limit,
    offset,
    clamp,
  ]);

  // Refresh list when any download completes
  const completedKeys = useMemo(
    () =>
      Object.values(downloads)
        .filter((d) => d.status === 'completed')
        .map((d) => d.workCode)
        .sort()
        .join(','),
    [downloads],
  );
  useEffect(() => {
    void refreshList();
  }, [
    refreshList,
    account.loggedIn,
    account.purchaseCount,
    refreshSignal,
    completedKeys,
  ]);

  useEffect(() => {
    const invalidate = () => {
      listRequest.current++;
      treeRequest.current++;
      activeCode.current = null;
    };
    return invalidate;
  }, []);

  const loadPlayTree = useCallback(
    async (purchase: DlsitePurchasedWork) => {
      if (!account.loggedIn) {
        onToast('请先登录 DLsite 账号再读取云端文件', 'info');
        return;
      }
      if (activeCode.current !== purchase.workCode) return;
      const request = ++treeRequest.current;
      setLoadingTree(true);
      try {
        const tree = await api.dlsiteGetPlayFiles(purchase.workCode);
        if (request !== treeRequest.current) return;
        if (tree.workCode.toUpperCase() !== purchase.workCode.toUpperCase()) {
          throw new Error('返回的文件清单不属于当前作品');
        }
        setPlayTree(tree);
      } catch (e) {
        if (request !== treeRequest.current) return;
        onToast(`获取云端文件清单失败：${String(e)}`, 'error');
        setPlayTree(null);
      } finally {
        if (request === treeRequest.current) setLoadingTree(false);
      }
    },
    [account.loggedIn, onToast],
  );

  const handleOpenDetail = useCallback(
    (purchase: DlsitePurchasedWork, startRename = false) => {
      onSelectPurchase();
      const pane = view.current?.closest('.content-scroll');
      if (pane && !activeCode.current) {
        listPosition.current = { top: pane.scrollTop, code: purchase.workCode };
      }
      activeCode.current = purchase.workCode;
      treeRequest.current++;
      setLoadingTree(false);
      setSelected(purchase);
      setTab('tracks');
      setPlayTree(null);
      setExpandedPaths({});
      setEditingTitle(startRename);
      setTitleDraft(purchase.title);
      setDescExpanded(false);
      if (account.loggedIn) {
        void loadPlayTree(purchase);
      }
    },
    [account.loggedIn, loadPlayTree, onSelectPurchase],
  );

  const handleSaveCloudTitle = async (
    workCode: string,
    nextTitle: string | null,
  ) => {
    setSavingTitle(true);
    try {
      const updated = await api.updateDlsitePurchaseTitle(workCode, nextTitle);
      setItems((prev) =>
        prev.map((item) => (item.workCode === workCode ? updated : item)),
      );
      setSelected((prev) =>
        prev && prev.workCode === workCode ? updated : prev,
      );
      setTitleDraft(updated.title);
      setEditingTitle(false);
      await onLibraryChanged?.();
      onToast(
        nextTitle === null
          ? '已恢复原标题'
          : '已更新标题并锁定（后续自动获取不会覆盖）',
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSavingTitle(false);
    }
  };

  const handleFetchCloudMetadata = useCallback(
    async (workCode: string) => {
      setFetchingMetadata(true);
      try {
        const res = await api.scrapeDlsitePurchaseMetadata(workCode);
        onToast(res.message, res.success ? 'success' : 'error');
        if (res.success) {
          const resp = await refreshList();
          if (!resp) return;
          if (!resp.items.some((i) => i.workCode === workCode)) {
            const exactResp = await api.dlsiteListPurchases({
              search: workCode,
              workType: 'all',
              localStatus: 'all',
              limit: 20,
              offset: 0,
            });
            const exact = exactResp.items.find(
              (i) => i.workCode.toUpperCase() === workCode.toUpperCase(),
            );
            if (exact) {
              setSelected((prev) =>
                prev && prev.workCode === workCode ? exact : prev,
              );
            }
          }
          await onLibraryChanged?.();
        }
      } catch (e) {
        onToast(e instanceof Error ? e.message : String(e), 'error');
      } finally {
        setFetchingMetadata(false);
      }
    },
    [refreshList, onLibraryChanged, onToast],
  );

  // Open a specific cloud work directly when navigated from Library / Search / Home
  useEffect(() => {
    if (!focusWorkCode) return;
    const upper = focusWorkCode.trim().toUpperCase();
    let cancelled = false;
    void api
      .dlsiteListPurchases({
        search: upper,
        workType: 'all',
        localStatus: 'all',
        limit: 30,
        offset: 0,
      })
      .then((resp) => {
        if (cancelled) return;
        const exact = resp.items.find(
          (item) => item.workCode.toUpperCase() === upper,
        );
        if (exact) {
          handleOpenDetail(exact);
        } else {
          onToast(`未在已购列表中找到 ${upper}`, 'info');
        }
      })
      .catch((e) => {
        if (!cancelled) onToast(`加载云端作品失败：${String(e)}`, 'error');
      })
      .finally(() => {
        if (!cancelled) onConsumeFocusWorkCode?.();
      });
    return () => {
      cancelled = true;
    };
  }, [focusWorkCode, handleOpenDetail, onConsumeFocusWorkCode, onToast]);

  const handleOpenLogin = async () => {
    setAuthBusy(true);
    try {
      const status = await api.dlsiteOpenLoginWindow();
      onAccountChange(status);
      onToast('已打开 DLsite 登录窗口，完成登录后将自动捕获登录态', 'info');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
      setShowCookieImport(true);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCheckLogin = async () => {
    setAuthBusy(true);
    try {
      const status = await api.dlsiteCheckLoginWindow();
      onAccountChange(status);
      onToast('DLsite 登录成功，正在同步已购作品...', 'success');
      await handleSync();
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleImportCookie = async () => {
    if (!cookieInput.trim()) return;
    setAuthBusy(true);
    try {
      const status = await api.dlsiteImportCookieString(cookieInput.trim());
      onAccountChange(status);
      setCookieInput('');
      setShowCookieImport(false);
      onToast('Cookie 校验成功，正在同步已购作品...', 'success');
      await handleSync();
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      const status = await api.dlsiteLogout();
      onAccountChange(status);
      treeRequest.current++;
      setLoadingTree(false);
      setPlayTree(null);
      onToast('已退出 DLsite 登录（已同步的缓存列表保留供离线查阅）', 'info');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const report = await api.dlsiteSyncPurchases();
      const nextStatus = await api.dlsiteAccountStatus();
      onAccountChange(nextStatus);
      await refreshList();
      onToast(
        `同步完成：共 ${report.syncedWorks} 部已购作品，其中 ${report.matchedLocal} 部已在本地媒体库`,
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handlePickDownloadDir = async () => {
    const picked = await pickDirectoryPath();
    if (!picked) return;
    await onSettingsChange({ ...settings, downloadDir: picked });
    onToast(`默认下载目录已设为：${picked}`, 'success');
  };

  const handleStartDownload = useCallback(
    async (purchase: DlsitePurchasedWork) => {
      if (!account.loggedIn) {
        onToast('请先登录 DLsite 账号再下载作品', 'info');
        return;
      }
      let dir = settings.downloadDir.trim();
      if (!dir && isTauriRuntime()) {
        const picked = await pickDirectoryPath();
        if (!picked) return;
        dir = picked;
        await onSettingsChange({ ...settings, downloadDir: picked });
      }
      try {
        const task = await api.dlsiteStartDownload(
          purchase.workCode,
          dir || undefined,
        );
        onDownloadStarted(task);
        onToast(`已开始下载 ${purchase.workCode}`, 'success');
      } catch (e) {
        onToast(e instanceof Error ? e.message : String(e), 'error');
      }
    },
    [account.loggedIn, onDownloadStarted, onSettingsChange, onToast, settings],
  );

  const handleCardContextMenu = useCallback(
    (e: React.MouseEvent, purchase: DlsitePurchasedWork) => {
      if (onPurchaseContextMenu) {
        onPurchaseContextMenu(e, purchase);
        return;
      }
      const menuItems: ContextMenuItem[] = [
        {
          id: 'open-cloud',
          label: '打开云端文件清单',
          icon: <Cloud size={13} />,
          onSelect: () => handleOpenDetail(purchase),
        },
        {
          id: 'edit-title',
          label: '编辑标题',
          icon: <Pencil size={13} />,
          onSelect: () => {
            if (onEditPurchaseTitle) {
              onEditPurchaseTitle(purchase);
            } else {
              handleOpenDetail(purchase, true);
            }
          },
        },
        {
          id: 'fetch-meta',
          label: '获取 DLsite 资料',
          icon: <CloudDownload size={13} />,
          onSelect: () => void handleFetchCloudMetadata(purchase.workCode),
        },
        purchase.localWorkId
          ? {
              id: 'open-local',
              label: '跳转本地作品',
              icon: <HardDrive size={13} />,
              onSelect: () => onOpenLocalWork(purchase.localWorkId!),
            }
          : {
              id: 'download',
              label: '下载到本地媒体库',
              icon: <Download size={13} />,
              onSelect: () => void handleStartDownload(purchase),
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
          onSelect: () => {
            void navigator.clipboard?.writeText(purchase.workCode);
            onToast('已复制作品编号', 'success');
          },
        },
        {
          id: 'copy-title',
          label: '复制标题',
          icon: <Copy size={13} />,
          onSelect: () => {
            void navigator.clipboard?.writeText(purchase.title);
            onToast('已复制标题', 'success');
          },
        },
      ];
      openMenu(e, menuItems);
    },
    [
      handleFetchCloudMetadata,
      handleOpenDetail,
      handleStartDownload,
      onEditPurchaseTitle,
      onOpenLocalWork,
      onPurchaseContextMenu,
      onToast,
      openMenu,
    ],
  );

  const handleMountSingleSubtitle = async (
    purchase: DlsitePurchasedWork,
    track: MediaEntry,
  ) => {
    const picked = await pickSubtitlePath();
    if (!picked) return;
    try {
      const mounted = await api.mountSubtitleForTrack(
        purchase.workCode.toUpperCase(),
        track.virtualPath,
        picked,
      );
      setPlayTree((prev) =>
        prev && prev.workCode === purchase.workCode
          ? {
              ...prev,
              files: prev.files.map((f) =>
                f.virtualPath === track.virtualPath
                  ? {
                      ...f,
                      mountedSubtitlePath: mounted.subtitlePath,
                      mountedSubtitleName: mounted.subtitleName,
                    }
                  : f,
              ),
            }
          : prev,
      );
      onToast(`已挂载字幕：${mounted.subtitleName}`, 'success');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleUnmountSingleSubtitle = async (
    purchase: DlsitePurchasedWork,
    track: MediaEntry,
  ) => {
    try {
      await api.unmountSubtitleForTrack(
        purchase.workCode.toUpperCase(),
        track.virtualPath,
      );
      setPlayTree((prev) =>
        prev && prev.workCode === purchase.workCode
          ? {
              ...prev,
              files: prev.files.map((f) =>
                f.virtualPath === track.virtualPath
                  ? {
                      ...f,
                      mountedSubtitlePath: null,
                      mountedSubtitleName: null,
                    }
                  : f,
              ),
            }
          : prev,
      );
      onToast('已卸载字幕', 'info');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleBatchMountFolder = async (purchase: DlsitePurchasedWork) => {
    if (!playTree) return;
    const audios = playTree.files.filter((f) => !f.isDir && f.kind === 'audio');
    if (audios.length === 0) {
      onToast('当前云端清单中没有可挂载字幕的音轨', 'info');
      return;
    }
    const folder = await pickSubtitleFolder();
    if (!folder) return;
    try {
      const report = await api.mountSubtitlesFromFolder(
        purchase.workCode.toUpperCase(),
        folder,
        audios.map((a) => ({ virtualPath: a.virtualPath, name: a.name })),
      );
      onToast(
        `发现 ${report.totalSubtitlesFound} 个字幕文件，成功自动匹配 ${report.matched} 条音轨`,
        report.matched > 0 ? 'success' : 'info',
      );
      await loadPlayTree(purchase);
      await refreshList();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleBatchMountFiles = async (purchase: DlsitePurchasedWork) => {
    if (!playTree) return;
    const audios = playTree.files.filter((f) => !f.isDir && f.kind === 'audio');
    if (audios.length === 0) {
      onToast('当前云端清单中没有可挂载字幕的音轨', 'info');
      return;
    }
    const picked = await pickSubtitleFiles();
    if (picked.length === 0) return;
    try {
      const report = await api.mountSubtitlesFromFiles(
        purchase.workCode.toUpperCase(),
        picked,
        audios.map((a) => ({ virtualPath: a.virtualPath, name: a.name })),
      );
      onToast(
        `已选 ${report.totalSubtitlesFound} 个字幕文件，成功自动匹配 ${report.matched} 条音轨`,
        report.matched > 0 ? 'success' : 'info',
      );
      await loadPlayTree(purchase);
      await refreshList();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const activeDownloadList = useMemo(
    () => Object.values(downloads),
    [downloads],
  );

  const album = useAlbum(playTree?.files ?? []);
  const activeTab = tab === 'tracks' && !album.tracks.length ? 'files' : tab;
  // --- Detail View for a Selected Purchased Work ---
  if (selected) {
    const files = playTree?.files || [];
    const treeNodes = buildFileTree(files);
    const audioFiles = files.filter((f) => !f.isDir && f.kind === 'audio');
    const imageFiles = files.filter(
      (f) => !f.isDir && f.kind === 'image' && !f.isScrambled,
    );
    const pdfFiles = files.filter((f) => !f.isDir && f.kind === 'pdf');
    const virtualWork = toVirtualWorkDetail(selected, files);
    const dlTask = downloads[selected.workCode];

    const dirPaths = files.filter((f) => f.isDir).map((f) => f.virtualPath);
    const allDirsExpanded =
      dirPaths.length > 0 && dirPaths.every((p) => Boolean(expandedPaths[p]));

    const isExpanded = (vp: string) => Boolean(expandedPaths[vp]);

    const toggleExpand = (vp: string) => {
      setExpandedPaths((prev) => ({
        ...prev,
        [vp]: !prev[vp],
      }));
    };

    const toggleExpandAll = () => {
      if (allDirsExpanded) {
        setExpandedPaths({});
      } else {
        const next: Record<string, boolean> = {};
        for (const p of dirPaths) next[p] = true;
        setExpandedPaths(next);
      }
    };

    const handleOpenEntry = async (entry: MediaEntry) => {
      if (entry.kind === 'audio') {
        const queue = preferredVersion(audioVersions(files), entry.id)
          ?.tracks ?? [entry];
        onPlayAudio(virtualWork, entry, queue, 0);
      } else if (entry.kind === 'image') {
        if (entry.isScrambled) {
          onToast(
            '该图片受 DLsite Play 瓦片加密保护，请在官方 Play 窗口打开或下载原包阅读',
            'info',
          );
          return;
        }
        const imgs = getSiblingEntriesByKind(files, entry, 'image').filter(
          (i) => !i.isScrambled,
        );
        const idx = Math.max(
          0,
          imgs.findIndex((i) => i.id === entry.id),
        );
        onOpenImageReader(virtualWork, imgs, idx);
      } else if (entry.kind === 'pdf') {
        onOpenPdfReader(virtualWork, entry);
      } else if (
        (entry.kind === 'text' || entry.kind === 'subtitle') &&
        entry.remoteWorkCode &&
        entry.remoteOptimizedName
      ) {
        try {
          const preview = await api.dlsiteReadPlayText(
            entry.remoteWorkCode,
            entry.remoteOptimizedName,
            entry.name,
            entry.remoteRevision,
          );
          onOpenTextViewer(preview);
        } catch (e) {
          onToast(`读取云端文本失败：${String(e)}`, 'error');
        }
      }
    };

    const renderNode = (node: FileTreeNode, depth: number) => {
      const entry = node.entry;
      if (!entry) return null;
      if (node.isDir) {
        const open = isExpanded(node.virtualPath);
        return (
          <div key={node.virtualPath}>
            <div
              className="tree-row"
              tabIndex={0}
              role="button"
              aria-expanded={open}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (['ArrowRight', 'ArrowLeft', 'Enter', ' '].includes(e.key)) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (
                    e.key === 'Enter' ||
                    e.key === ' ' ||
                    open === (e.key === 'ArrowLeft')
                  )
                    toggleExpand(node.virtualPath);
                }
              }}
              style={{ paddingLeft: `${14 + depth * 20}px` }}
              onClick={() => toggleExpand(node.virtualPath)}
              onContextMenu={(e) =>
                openMenu(e, [
                  {
                    id: 'toggle',
                    label: open ? '折叠文件夹' : '展开文件夹',
                    icon: open ? (
                      <Folder size={13} />
                    ) : (
                      <FolderOpen size={13} />
                    ),
                    onSelect: () => toggleExpand(node.virtualPath),
                  },
                  { type: 'separator', id: 'sep' },
                  {
                    id: 'copy',
                    label: '复制文件夹名',
                    icon: <Copy size={13} />,
                    onSelect: () => {
                      void navigator.clipboard?.writeText(node.name);
                      onToast('已复制名称', 'success');
                    },
                  },
                ])
              }
            >
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              {open ? (
                <FolderOpen size={16} color="var(--text-secondary)" />
              ) : (
                <Folder size={16} color="var(--text-secondary)" />
              )}
              <span className="tree-row-name" style={{ fontWeight: 600 }}>
                {node.name}
              </span>
            </div>
            {open && node.children.map((ch) => renderNode(ch, depth + 1))}
          </div>
        );
      }

      const isPlaying =
        playingWorkCode === selected.workCode && playingFileId === entry.id;
      const icon =
        entry.kind === 'audio' ? (
          <Music
            size={15}
            color={isPlaying ? 'var(--accent)' : 'var(--text-secondary)'}
          />
        ) : entry.kind === 'image' ? (
          <ImageIcon size={15} color="var(--slate-blue)" />
        ) : entry.kind === 'pdf' ? (
          <BookOpen size={15} color="var(--accent)" />
        ) : entry.kind === 'subtitle' ? (
          <Captions size={15} color="var(--sage)" />
        ) : (
          <FileText size={15} color="var(--text-tertiary)" />
        );

      return (
        <div
          key={entry.id}
          className={`tree-row ${isPlaying ? 'playing' : ''}`}
          style={{ paddingLeft: `${26 + depth * 20}px` }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (
              e.target === e.currentTarget &&
              (e.key === 'Enter' || e.key === ' ')
            ) {
              e.preventDefault();
              e.stopPropagation();
              void handleOpenEntry(entry);
            }
          }}
          onClick={() => void handleOpenEntry(entry)}
          onContextMenu={(e) => {
            const menuItems: ContextMenuItem[] = [
              {
                id: 'open',
                label:
                  entry.kind === 'audio'
                    ? '云端播放音轨'
                    : entry.kind === 'image'
                      ? '阅读图片'
                      : entry.kind === 'pdf'
                        ? '阅读 PDF'
                        : '预览内容',
                icon:
                  entry.kind === 'audio' ? (
                    <Play size={13} />
                  ) : (
                    <BookOpen size={13} />
                  ),
                onSelect: () => void handleOpenEntry(entry),
              },
            ];
            if (entry.kind === 'audio' && isTauriRuntime()) {
              menuItems.push({
                id: 'mount-sub',
                label: entry.mountedSubtitleName
                  ? '更换外挂字幕'
                  : '挂载外挂字幕',
                icon: <FileUp size={13} />,
                onSelect: () => void handleMountSingleSubtitle(selected, entry),
              });
              if (entry.mountedSubtitleName) {
                menuItems.push({
                  id: 'unmount-sub',
                  label: '卸载字幕',
                  danger: true,
                  onSelect: () =>
                    void handleUnmountSingleSubtitle(selected, entry),
                });
              }
            }
            menuItems.push(
              { type: 'separator', id: 'sep' },
              {
                id: 'copy',
                label: '复制文件名',
                icon: <Copy size={13} />,
                onSelect: () => {
                  void navigator.clipboard?.writeText(entry.name);
                  onToast('已复制文件名', 'success');
                },
              },
            );
            openMenu(e, menuItems);
          }}
        >
          {icon}
          <span className="tree-row-name" title={entry.virtualPath}>
            {entry.name}
          </span>
          <div className="tree-row-meta">
            {entry.isScrambled && (
              <span
                className="mini-tag"
                title="需在官方 Play 窗口查看或下载原包"
              >
                已加密图
              </span>
            )}
            {entry.mountedSubtitleName ? (
              <span
                className="pill pill-sub"
                title={entry.mountedSubtitlePath || ''}
              >
                已挂: {entry.mountedSubtitleName}
              </span>
            ) : entry.matchedSubtitleId ? (
              <span className="pill pill-sub">云端配字幕</span>
            ) : null}
            {entry.audioFormat && <span>{entry.audioFormat}</span>}
            {entry.durationSec ? (
              <span>{formatDuration(entry.durationSec)}</span>
            ) : null}
            <span>{formatBytes(entry.sizeBytes)}</span>
          </div>
          {entry.kind === 'audio' && isTauriRuntime() && (
            <div className="tree-row-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleMountSingleSubtitle(selected, entry);
                }}
              >
                <FileUp size={12} />
                {entry.mountedSubtitleName ? '更换字幕' : '挂载字幕'}
              </button>
              {entry.mountedSubtitleName && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleUnmountSingleSubtitle(selected, entry);
                  }}
                >
                  卸载
                </button>
              )}
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="detail-wrap" ref={view}>
        <div className="detail-topbar">
          <button type="button" className="btn" onClick={closeDetail}>
            <ArrowLeft size={15} />
            返回已购列表
          </button>

          <details className="manage-work">
            <summary aria-label="更多作品操作">
              <Ellipsis size={20} />
            </summary>
            <div
              className="popover-menu"
              onClick={(e) => {
                e.currentTarget.closest('details')!.open = false;
              }}
            >
              <button
                type="button"
                className="btn"
                disabled={fetchingMetadata}
                onClick={() => void handleFetchCloudMetadata(selected.workCode)}
              >
                <CloudDownload size={14} />
                {fetchingMetadata ? '获取中...' : '获取 DLsite 资料'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void api.dlsiteOpenPlayWindow(selected.workCode)}
              >
                <ExternalLink size={14} />
                DLsite Play 窗口
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void api.openExternalUrl(dlsiteWorkUrl(selected.workCode))
                }
              >
                <ExternalLink size={14} />
                商品原页
              </button>
            </div>
          </details>
        </div>

        <section className="detail-hero">
          <div className="detail-cover-box">
            <div className="detail-cover-frame">
              {selected.coverUrl || selected.thumbUrl ? (
                <img
                  src={selected.coverUrl || selected.thumbUrl || ''}
                  alt={selected.title}
                />
              ) : (
                <div className="work-cover-placeholder">
                  <div className="work-cover-placeholder-code">
                    {selected.workCode}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="detail-info">
            <div className="detail-badges">
              <span className="pill pill-code">{selected.workCode}</span>
              <span className="pill pill-type">
                {workTypeLabel(selected.workType)}
              </span>
              {selected.localWorkId ? (
                <span className="pill pill-sub">
                  <HardDrive size={11} />
                  本地已有
                </span>
              ) : (
                <span className="pill pill-cloud">
                  <Cloud size={11} />
                  仅云端
                </span>
              )}
              <span className="mini-tag">
                {ageRatingLabel(selected.ageRating)}
              </span>
              {selected.releaseDate && (
                <span
                  className="mini-tag"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {selected.releaseDate}
                </span>
              )}
              {selected.dlsiteRating != null && selected.dlsiteRating > 0 && (
                <span
                  className="mini-tag"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                  }}
                >
                  <Star size={11} fill="currentColor" color="var(--amber)" />
                  {selected.dlsiteRating.toFixed(2)}
                  {selected.dlsiteReviewCount
                    ? ` (${selected.dlsiteReviewCount})`
                    : ''}
                </span>
              )}
            </div>

            {editingTitle ? (
              <form
                className="detail-title-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = titleDraft.trim();
                  if (!trimmed) {
                    onToast('标题不能为空', 'error');
                    return;
                  }
                  if (trimmed === selected.title) {
                    setEditingTitle(false);
                    return;
                  }
                  void handleSaveCloudTitle(selected.workCode, trimmed);
                }}
              >
                <input
                  type="text"
                  className="text-input detail-title-input"
                  value={titleDraft}
                  disabled={savingTitle}
                  autoFocus
                  aria-label="编辑云端作品标题"
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingTitle(false);
                      setTitleDraft(selected.title);
                    }
                  }}
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={savingTitle || !titleDraft.trim()}
                >
                  <Check size={13} />
                  保存
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={savingTitle}
                  onClick={() => {
                    setEditingTitle(false);
                    setTitleDraft(selected.title);
                  }}
                >
                  <X size={13} />
                  取消
                </button>
              </form>
            ) : (
              <div className="detail-title-row">
                <h1 className="detail-title">{selected.title}</h1>
                <button
                  type="button"
                  className="detail-title-edit-btn"
                  title="编辑标题"
                  aria-label="编辑标题"
                  onClick={() => {
                    setTitleDraft(selected.title);
                    setEditingTitle(true);
                  }}
                >
                  <Pencil size={14} />
                </button>
              </div>
            )}

            {(selected.titleLocked ||
              (selected.originalTitle &&
                selected.originalTitle !== selected.title)) && (
              <div className="detail-original-title-row">
                <span>
                  {selected.originalTitle &&
                  selected.originalTitle !== selected.title
                    ? `原标题：${selected.originalTitle}`
                    : '已自定义标题（已锁定）'}
                </span>
                {selected.titleLocked && (
                  <button
                    type="button"
                    className="detail-restore-title-btn"
                    disabled={savingTitle}
                    onClick={() =>
                      void handleSaveCloudTitle(selected.workCode, null)
                    }
                  >
                    <RotateCcw size={12} />
                    恢复原标题
                  </button>
                )}
              </div>
            )}

            <div className="detail-meta-grid">
              {selected.circleName && (
                <div className="meta-row">
                  <span className="meta-label">社团</span>
                  <div className="meta-values">{selected.circleName}</div>
                </div>
              )}
              {selected.cvs.length > 0 && (
                <div className="meta-row">
                  <span className="meta-label">声优 CV</span>
                  <div className="meta-values">
                    {selected.cvs.map((cv) => (
                      <span key={cv} className="clickable-pill cv">
                        {cv}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {((selected.illustrators && selected.illustrators.length > 0) ||
                (selected.scenarios && selected.scenarios.length > 0)) && (
                <div className="meta-row">
                  <span className="meta-label">制作阵容</span>
                  <div
                    className="meta-values"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {selected.illustrators &&
                      selected.illustrators.length > 0 && (
                        <span>插画：{selected.illustrators.join(' / ')}</span>
                      )}
                    {selected.scenarios && selected.scenarios.length > 0 && (
                      <span>剧本：{selected.scenarios.join(' / ')}</span>
                    )}
                  </div>
                </div>
              )}
              {selected.tags.length > 0 && (
                <div className="meta-row">
                  <span className="meta-label">标签</span>
                  <div className="meta-values">
                    {selected.tags.map((tag) => (
                      <span key={tag} className="clickable-pill">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="detail-controls-bar">
              {audioFiles.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    onPlayAudio(virtualWork, album.resume, album.tracks, 0)
                  }
                >
                  <Play size={15} fill="currentColor" />
                  云端在线播放 ({album.tracks.length} 轨)
                </button>
              )}
              {pdfFiles.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenPdfReader(virtualWork, pdfFiles[0])}
                >
                  <BookOpen size={15} />
                  阅读 PDF
                </button>
              )}
              {imageFiles.length > 0 && audioFiles.length === 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenImageReader(virtualWork, imageFiles, 0)}
                >
                  <BookOpen size={15} />
                  阅读图集 ({imageFiles.length}P)
                </button>
              )}

              {selected.localWorkId ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => onOpenLocalWork(selected.localWorkId!)}
                >
                  <HardDrive size={14} />
                  跳转本地作品
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={
                    dlTask?.status === 'downloading' ||
                    dlTask?.status === 'resolving' ||
                    dlTask?.status === 'scanning'
                  }
                  onClick={() => void handleStartDownload(selected)}
                >
                  <Download size={14} />
                  {dlTask?.status === 'downloading'
                    ? `下载中 ${dlTask.totalBytes ? Math.round((dlTask.downloadedBytes / dlTask.totalBytes) * 100) + '%' : formatBytes(dlTask.downloadedBytes)}`
                    : '下载到本地库'}
                </button>
              )}
              <FavoriteButton work={selected} withText className="btn" />
            </div>
          </div>
        </section>

        <div className="album-tabs">
          {album.tracks.length > 0 && (
            <button
              aria-pressed={activeTab === 'tracks'}
              onClick={() => setTab('tracks')}
            >
              音轨
            </button>
          )}
          <button
            aria-pressed={activeTab === 'about'}
            onClick={() => setTab('about')}
          >
            作品介绍
          </button>
          <button
            aria-pressed={activeTab === 'files'}
            onClick={() => setTab('files')}
          >
            文件
          </button>
        </div>
        {activeTab === 'about' && (
          <section className="album-about">
            <p>
              {selected.purchasedAt} · {formatBytes(selected.contentSizeBytes)}{' '}
              · 已挂载 {selected.mountedSubtitleCount} 条字幕
            </p>
            {selected.description && (
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
              >
                <p
                  className="detail-description"
                  style={
                    !descExpanded && selected.description.length > 260
                      ? {
                          display: '-webkit-box',
                          WebkitLineClamp: 4,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }
                      : undefined
                  }
                >
                  {selected.description}
                </p>
                {selected.description.length > 260 && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setDescExpanded((v) => !v)}
                    >
                      {descExpanded ? '收起简介' : '展开全部简介'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
        {isTauriRuntime() && audioFiles.length > 0 && activeTab !== 'about' && (
          <div className="mount-cloud">
            <button
              className="btn btn-sm"
              onClick={() => void handleBatchMountFiles(selected)}
            >
              <FileUp size={14} />
              批量选择字幕
            </button>
            <button
              className="btn btn-sm"
              onClick={() => void handleBatchMountFolder(selected)}
            >
              <FolderUp size={14} />
              挂载字幕文件夹
            </button>
          </div>
        )}
        {activeTab === 'tracks' && (
          <AlbumTracks
            album={album}
            files={files}
            playingId={
              playingWorkCode === selected.workCode ? playingFileId : null
            }
            onPlay={(t) => onPlayAudio(virtualWork, t, album.tracks, 0)}
            onMore={(e, t) =>
              openMenu(e, [
                {
                  id: 'play',
                  label: '播放音轨',
                  onSelect: () => onPlayAudio(virtualWork, t, album.tracks, 0),
                },
                {
                  id: 'mount',
                  label: '挂载字幕',
                  onSelect: () => void handleMountSingleSubtitle(selected, t),
                },
                ...(t.mountedSubtitlePath
                  ? [
                      {
                        id: 'unmount',
                        label: '解除挂载',
                        onSelect: () =>
                          void handleUnmountSingleSubtitle(selected, t),
                      },
                    ]
                  : []),
              ])
            }
          />
        )}
        {activeTab === 'files' && (
          <div className="tree-panel">
            <div className="tree-toolbar">
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <Cloud size={15} color="var(--slate-blue)" />
                <strong style={{ fontSize: '13.5px' }}>
                  DLsite Play 云端文件清单
                </strong>
                {playTree?.revision && (
                  <span className="mini-tag">rev {playTree.revision}</span>
                )}
              </div>
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                {dirPaths.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={toggleExpandAll}
                  >
                    {allDirsExpanded ? '全部折叠' : '全部展开'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loadingTree}
                  onClick={() => void loadPlayTree(selected)}
                >
                  <RefreshCw size={13} />
                  刷新清单
                </button>
              </div>
            </div>

            <div className="tree-list">
              {loadingTree ? (
                <div className="empty-state" style={{ minHeight: '160px' }}>
                  <p>正在拉取 DLsite Play 文件树与授权令牌...</p>
                </div>
              ) : !account.loggedIn ? (
                <div className="empty-state" style={{ minHeight: '160px' }}>
                  <p>当前未登录，请先返回列表页登录 DLsite 账号后在线播放。</p>
                </div>
              ) : playTree && !playTree.playable ? (
                <div className="empty-state" style={{ minHeight: '160px' }}>
                  <p>{playTree.message || '该作品暂不支持在线直读'}</p>
                  <div
                    style={{ display: 'flex', gap: '8px', marginTop: '8px' }}
                  >
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleStartDownload(selected)}
                    >
                      <Download size={13} />
                      下载到本地库
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void api.dlsiteOpenPlayWindow(selected.workCode)
                      }
                    >
                      <ExternalLink size={13} />在 DLsite Play 窗口打开
                    </button>
                  </div>
                </div>
              ) : treeNodes.length === 0 ? (
                <div className="empty-state" style={{ minHeight: '160px' }}>
                  <p>云端清单为空。</p>
                </div>
              ) : (
                treeNodes.map((n) => renderNode(n, 0))
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // --- Main Purchased Works Overview ---
  return (
    <div className="dlsite-view" ref={view}>
      <h1 className="purchase-title">DLsite 已购</h1>
      {/* Account & Sync Banner */}
      <section className="dlsite-auth-card">
        <div className="dlsite-auth-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              className={`dlsite-status-badge ${account.loggedIn ? 'on' : ''}`}
            >
              <Cloud size={18} />
            </div>
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <h2 style={{ margin: 0, fontSize: '16px' }}>
                  {account.loggedIn ? '已连接 DLsite 账号' : '登录 DLsite 账号'}
                </h2>
                {account.loggedIn && account.customerId && (
                  <span className="pill pill-code">
                    ID: {account.customerId}
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: '12.5px',
                  color: 'var(--text-tertiary)',
                  marginTop: '2px',
                }}
              >
                {account.loggedIn
                  ? `当前匹配 ${total} / 全部 ${localCount + cloudOnlyCount} 部已购（本地已有 ${localCount} · 仅云端 ${cloudOnlyCount}）${lastSyncedAt ? ` · 上次同步 ${lastSyncedAt.slice(0, 16).replace('T', ' ')}` : ''}`
                  : '使用内置 WebView 登录窗口完成验证（支持二步验证 / 人机验证，不保存明文密码）。'}
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            {account.loggedIn ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={syncing}
                  onClick={() => void handleSync()}
                >
                  <RefreshCw size={14} className={syncing ? 'spin' : ''} />
                  {syncing ? '同步中...' : '同步已购列表'}
                </button>
                {isTauriRuntime() && (
                  <button
                    type="button"
                    className="btn"
                    title={settings.downloadDir || '选择默认下载目录'}
                    onClick={() => void handlePickDownloadDir()}
                  >
                    <FolderOpen size={14} />
                    {settings.downloadDir ? '已设下载目录' : '设置下载目录'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleLogout()}
                >
                  <LogOut size={14} />
                  退出登录
                </button>
              </>
            ) : (
              <>
                <button
                  id="btn-dlsite-login-window"
                  type="button"
                  className="btn btn-primary"
                  disabled={authBusy}
                  onClick={() => void handleOpenLogin()}
                >
                  <LogIn size={15} />
                  打开 DLsite 登录窗口
                </button>
                {account.loginWindowOpen && (
                  <button
                    type="button"
                    className="btn"
                    disabled={authBusy}
                    onClick={() => void handleCheckLogin()}
                  >
                    <CheckCircle2 size={14} />
                    我已登录，立即检测
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowCookieImport((v) => !v)}
                >
                  <KeyRound size={14} />
                  手动粘贴 Cookie
                </button>
              </>
            )}
          </div>
        </div>

        {!account.loggedIn && showCookieImport && (
          <div className="dlsite-cookie-box">
            <textarea
              className="textarea-field"
              style={{
                minHeight: '72px',
                fontFamily: 'var(--font-mono)',
                fontSize: '12px',
              }}
              placeholder="从浏览器开发者工具复制 dlsite.com / play.dlsite.com 的完整 Cookie 请求头粘贴到此处..."
              value={cookieInput}
              onChange={(e) => setCookieInput(e.target.value)}
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
              }}
            >
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowCookieImport(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={authBusy || !cookieInput.trim()}
                onClick={() => void handleImportCookie()}
              >
                验证并导入
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Active Downloads Panel */}
      {activeDownloadList.length > 0 && (
        <section className="dlsite-downloads-card">
          <div
            style={{
              fontSize: '12.5px',
              fontWeight: 600,
              color: 'var(--text-secondary)',
            }}
          >
            下载队列 ({activeDownloadList.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {activeDownloadList.map((dl) => {
              const pct =
                dl.totalBytes && dl.totalBytes > 0
                  ? Math.min(
                      100,
                      Math.round((dl.downloadedBytes / dl.totalBytes) * 100),
                    )
                  : null;
              return (
                <div key={dl.workCode} className="dl-row">
                  <div className="dl-row-info">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <span className="pill pill-code">{dl.workCode}</span>
                      <span style={{ fontWeight: 600, fontSize: '13px' }}>
                        {dl.title}
                      </span>
                      <span className="mini-tag">
                        {downloadStatusText(dl.status)}
                        {dl.totalParts > 1
                          ? ` (${dl.partIndex}/${dl.totalParts})`
                          : ''}
                      </span>
                    </div>
                    <div className="dl-progress-track">
                      <div
                        className="dl-progress-fill"
                        style={{
                          width: `${dl.status === 'completed' ? 100 : (pct ?? 15)}%`,
                        }}
                      />
                    </div>
                    <div
                      style={{
                        fontSize: '11.5px',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {dl.error
                        ? dl.error
                        : `${formatBytes(dl.downloadedBytes)}${dl.totalBytes ? ` / ${formatBytes(dl.totalBytes)}` : ''}${dl.speedBps > 0 ? ` · ${formatBytes(dl.speedBps)}/s` : ''}${dl.currentFile ? ` · ${dl.currentFile}` : ''}`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {dl.status === 'completed' && dl.localWorkId ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onOpenLocalWork(dl.localWorkId!)}
                      >
                        打开本地作品
                      </button>
                    ) : dl.status === 'downloading' ||
                      dl.status === 'resolving' ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void api.dlsiteCancelDownload(dl.workCode)
                        }
                      >
                        <Square size={12} />
                        取消
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter & Sort Sub-Toolbar (uses unified topbar search) */}
      <div className="dlsite-subtoolbar">
        <div
          className="segmented-control"
          role="tablist"
          aria-label="本地状态筛选"
        >
          {(
            [
              ['all', `全部 (${localCount + cloudOnlyCount})`],
              ['local', `本地已有 (${localCount})`],
              ['cloud_only', `仅云端 (${cloudOnlyCount})`],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              role="tab"
              aria-selected={localStatus === val}
              className={`segment-btn ${localStatus === val ? 'active' : ''}`}
              onClick={() => setLocalStatus(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <select
            aria-label="类型筛选"
            className="select-control"
            value={workType}
            onChange={(e) => setWorkType(e.target.value)}
          >
            <option value="all">类型：全部</option>
            <option value="audio">音声 / ASMR</option>
            <option value="comic">漫画 / CG</option>
            <option value="game">游戏 / 其他</option>
          </select>
          <select
            aria-label="排序方式"
            className="select-control"
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as DlsitePurchaseQuery['sortBy'])
            }
          >
            <option value="purchased_at">购买时间</option>
            <option value="release_date">发售日期</option>
            <option value="content_size_bytes">文件大小</option>
            <option value="work_code">作品号</option>
            <option value="title">标题</option>
          </select>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
          >
            {sortDir === 'desc' ? '降序' : '升序'}
          </button>
        </div>
      </div>

      {/* Purchased Works Grid */}
      {loadingList ? (
        <div className="empty-state">
          <p>正在加载已购作品...</p>
        </div>
      ) : listError ? (
        <div className="empty-state" role="alert">
          <p>加载已购作品失败</p>
          <button
            type="button"
            className="btn"
            onClick={() => void refreshList()}
          >
            重试
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>
            {account.loggedIn
              ? '暂无已购作品缓存'
              : '登录并同步以浏览 DLsite 已购作品'}
          </h3>
          <p>
            {account.loggedIn
              ? '点击上方「同步已购列表」从 DLsite Play 拉取你账号下的全部已购作品。'
              : '连接账号后可浏览已购列表、与本地媒体库自动去重对照，并支持云端直连播放、下载到本地和挂载外挂字幕。'}
          </p>
        </div>
      ) : (
        <div className="work-grid">
          {items.map((item) => {
            const work = {
              ...toVirtualWorkDetail(item, []),
              id: item.localWorkId || 0,
              isCloudOnly: !item.localWorkId,
              isDownloaded: !!item.localWorkId,
              totalDurationSec: item.localDurationSec || 0,
            };
            return (
              <WorkCard
                key={item.workCode}
                work={work}
                viewMode="grid"
                onOpen={() => handleOpenDetail(item)}
                onContextMenu={(e) => handleCardContextMenu(e, item)}
                onQuickAction={(w) => {
                  if (item.localWorkId || account.loggedIn) onQuickAction(w);
                  else handleOpenDetail(item);
                }}
              />
            );
          })}
        </div>
      )}
      {!loadingList && !listError && <Pagination page={page} total={total} />}
    </div>
  );
}
