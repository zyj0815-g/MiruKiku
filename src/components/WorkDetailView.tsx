import {
  Archive,
  ArrowLeft,
  Ellipsis,
  Bookmark,
  BookOpen,
  Captions,
  Check,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderUp,
  Gamepad2,
  Image as ImageIcon,
  Music,
  Pencil,
  Play,
  Rocket,
  RotateCcw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { FavoriteButton } from './LibraryUI';
import { useAlbum, audioVersions, preferredVersion } from '../hooks/album';
import { AlbumTracks } from './AlbumTracks';
import { useMemo, useState } from 'react';
import {
  api,
  isTauriRuntime,
  pickSubtitleFolder,
  pickSubtitlePath,
} from '../api/bridge';
import type {
  Collection,
  FileTreeNode,
  MediaEntry,
  ProgressStatus,
  WorkDetail,
} from '../types';
import {
  ageRatingLabel,
  buildFileTree,
  dlsiteWorkUrl,
  formatBytes,
  formatDuration,
  getSiblingEntriesByKind,
  imageResumeIndex,
  progressStatusLabel,
  workTypeLabel,
} from '../utils/format';
import { useContextMenu, type ContextMenuItem } from './ContextMenu';

interface WorkDetailViewProps {
  work: WorkDetail;
  collections: Collection[];
  playingFileId: number | null;
  onBack: () => void;
  onRefreshWork: () => Promise<void>;
  onWorkUpdated: (updated: WorkDetail) => void;
  onWorkDeleted: () => void;
  onFilterByFacet: (facet: 'cv' | 'circle' | 'tag', value: string) => void;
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
  onOpenTextViewer: (entry: MediaEntry) => void;
  onEditMetadata: () => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const STATUS_OPTIONS: ProgressStatus[] = [
  'unplayed',
  'in_progress',
  'completed',
  'on_hold',
  'wishlist',
];

export function WorkDetailView({
  work,
  collections,
  playingFileId,
  onBack,
  onRefreshWork,
  onWorkUpdated,
  onWorkDeleted,
  onFilterByFacet,
  onPlayAudio,
  onOpenImageReader,
  onOpenPdfReader,
  onOpenTextViewer,
  onEditMetadata,
  onToast,
}: WorkDetailViewProps) {
  const album = useAlbum(work.files, work.lastTrackId);
  const game = work.workType === 'game';
  const visual = work.workType === 'comic';
  const [activeTab, setActiveTab] = useState<
    'tracks' | 'about' | 'files' | 'gallery' | 'notes'
  >(
    game
      ? 'notes'
      : visual && work.files.some((f) => f.kind === 'image')
        ? 'gallery'
        : !visual && album.tracks.length
          ? 'tracks'
          : 'files',
  );
  const [fileFilter, setFileFilter] = useState<
    'all' | 'audio' | 'visual' | 'subtitle' | 'text'
  >('all');
  const [audioFmtFilter, setAudioFmtFilter] = useState<string>('ALL');
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>(
    {},
  );
  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);
  const [scraping, setScraping] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(work.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [notesDraft, setNotesDraft] = useState(work.notes);
  const [savingNotes, setSavingNotes] = useState(false);
  const { openMenu } = useContextMenu();

  const audioFiles = useMemo(
    () => work.files.filter((f) => !f.isDir && f.kind === 'audio'),
    [work.files],
  );
  const imageFiles = useMemo(
    () => work.files.filter((f) => !f.isDir && f.kind === 'image'),
    [work.files],
  );
  const pdfFiles = useMemo(
    () => work.files.filter((f) => !f.isDir && f.kind === 'pdf'),
    [work.files],
  );
  const exeFiles = useMemo(
    () => work.files.filter((f) => !f.isDir && f.kind === 'executable'),
    [work.files],
  );

  const audioFormats = useMemo(() => {
    const set = new Set<string>();
    audioFiles.forEach((f) => {
      if (f.audioFormat) set.add(f.audioFormat);
    });
    return Array.from(set).sort();
  }, [audioFiles]);

  const filteredFiles = useMemo(() => {
    if (fileFilter === 'all' && audioFmtFilter === 'ALL') return work.files;

    const matchesLeaf = (f: MediaEntry) => {
      if (f.isDir) return false;
      if (audioFmtFilter !== 'ALL') {
        return f.kind === 'audio' && f.audioFormat === audioFmtFilter;
      }
      if (fileFilter === 'audio') return f.kind === 'audio';
      if (fileFilter === 'visual')
        return f.kind === 'image' || f.kind === 'pdf';
      if (fileFilter === 'subtitle') return f.kind === 'subtitle';
      if (fileFilter === 'text') return f.kind === 'text';
      return true;
    };

    const keepDirs = new Set<string>();
    const keptLeaves = work.files.filter(matchesLeaf);
    for (const leaf of keptLeaves) {
      let cur = leaf.parentPath;
      while (cur) {
        keepDirs.add(cur);
        const idx = cur.lastIndexOf('/');
        cur = idx >= 0 ? cur.slice(0, idx) : '';
      }
    }
    return work.files.filter(
      (f) => (f.isDir && keepDirs.has(f.virtualPath)) || matchesLeaf(f),
    );
  }, [work.files, fileFilter, audioFmtFilter]);

  const treeNodes = useMemo(
    () => buildFileTree(filteredFiles),
    [filteredFiles],
  );

  const dirPaths = useMemo(
    () => filteredFiles.filter((f) => f.isDir).map((f) => f.virtualPath),
    [filteredFiles],
  );
  const allDirsExpanded =
    dirPaths.length > 0 && dirPaths.every((p) => Boolean(expandedPaths[p]));

  const isExpanded = (vpath: string) => Boolean(expandedPaths[vpath]);

  const toggleExpand = (vpath: string) => {
    setExpandedPaths((prev) => ({
      ...prev,
      [vpath]: !prev[vpath],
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

  const handlePrimaryPlay = () => {
    if (game) {
      void handleLaunchGame(work.launchTarget || undefined);
      return;
    }
    if (album.resume && !visual) {
      const t = album.resume;
      onPlayAudio(
        work,
        t,
        album.tracks,
        t.id === work.lastTrackId ? work.lastPositionSec : t.lastPosition,
      );
      return;
    }
    if (pdfFiles.length > 0) {
      onOpenPdfReader(work, pdfFiles[0]);
      return;
    }
    if (imageFiles.length > 0) {
      onOpenImageReader(
        work,
        imageFiles,
        imageResumeIndex(imageFiles, work.lastTrackId),
      );
      return;
    }
    setActiveTab('files');
  };

  const startEditTitle = () => {
    setTitleDraft(work.title);
    setEditingTitle(true);
  };

  const handleSaveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      onToast('标题不能为空', 'error');
      return;
    }
    if (trimmed === work.title) {
      setEditingTitle(false);
      return;
    }
    setSavingTitle(true);
    try {
      const updated = await api.updateWorkTitle(work.id, trimmed);
      onWorkUpdated(updated);
      await onRefreshWork();
      setEditingTitle(false);
      onToast('已更新标题并锁定（后续自动获取不会覆盖）', 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSavingTitle(false);
    }
  };

  const handleRestoreTitle = async () => {
    setSavingTitle(true);
    try {
      const updated = await api.updateWorkTitle(work.id, null);
      onWorkUpdated(updated);
      await onRefreshWork();
      setEditingTitle(false);
      onToast('已恢复原标题', 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSavingTitle(false);
    }
  };

  const handleScrape = async () => {
    if (!work.workCode) {
      onToast(
        '该作品没有 RJ/BJ/VJ 编号，请先点击「编辑元数据」填入编号。',
        'info',
      );
      onEditMetadata();
      return;
    }
    setScraping(true);
    try {
      const res = await api.scrapeWorkMetadata(work.id, work.workCode);
      if (res.success) {
        onToast(res.message, 'success');
        await onRefreshWork();
      } else {
        onToast(res.message, 'error');
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setScraping(false);
    }
  };

  const handleSetRating = async (rating: number) => {
    const next = work.userRating === rating ? 0 : rating;
    try {
      const updated = await api.updateWorkMetadata(work.id, {
        userRating: next,
      });
      onWorkUpdated(updated);
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleSetStatus = async (status: ProgressStatus) => {
    try {
      const updated = await api.updateWorkMetadata(work.id, {
        progressStatus: status,
      });
      onWorkUpdated(updated);
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleToggleCollection = async (collectionId: number) => {
    const exists = work.collections.includes(collectionId);
    try {
      await api.toggleWorkInCollection(collectionId, work.id, !exists);
      await onRefreshWork();
      onToast(exists ? '已移出收藏夹' : '已加入收藏夹', 'success');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleRevealFolder = async () => {
    try {
      await api.revealInFileManager(work.sourcePath);
      onToast(`已定位路径：${work.sourcePath}`, 'info');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleLaunchGame = async (target?: string) => {
    try {
      const launched = await api.launchWork(work.id, target);
      await onRefreshWork();
      onToast(`已启动：${launched}`, 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      const updated = await api.updateWorkMetadata(work.id, {
        notes: notesDraft,
      });
      onWorkUpdated(updated);
      onToast('笔记已保存', 'success');
    } catch (e) {
      onToast(String(e), 'error');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSetEntryAsCover = async (fileId: number) => {
    try {
      const updated = await api.setWorkCoverFromEntry(work.id, fileId);
      onWorkUpdated(updated);
      onToast('已将该图设为作品封面', 'success');
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const workSubtitleKey =
    work.workCode?.trim().toUpperCase() || `local:${work.id}`;

  const handleMountLocalSubtitle = async (entry: MediaEntry) => {
    const picked = await pickSubtitlePath();
    if (!picked) return;
    try {
      const mounted = await api.mountSubtitleForTrack(
        workSubtitleKey,
        entry.virtualPath,
        picked,
      );
      onToast(`已挂载字幕：${mounted.subtitleName}`, 'success');
      await onRefreshWork();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleUnmountLocalSubtitle = async (entry: MediaEntry) => {
    try {
      await api.unmountSubtitleForTrack(workSubtitleKey, entry.virtualPath);
      onToast('已卸载字幕', 'info');
      await onRefreshWork();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleBatchMountLocalFolder = async () => {
    if (audioFiles.length === 0) {
      onToast('当前作品中没有音轨可挂载字幕', 'info');
      return;
    }
    const folder = await pickSubtitleFolder();
    if (!folder) return;
    try {
      const report = await api.mountSubtitlesFromFolder(
        workSubtitleKey,
        folder,
        audioFiles.map((a) => ({ virtualPath: a.virtualPath, name: a.name })),
      );
      onToast(
        `发现 ${report.totalSubtitlesFound} 个字幕文件，成功自动匹配 ${report.matched} 条音轨`,
        report.matched > 0 ? 'success' : 'info',
      );
      await onRefreshWork();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const handleDeleteWork = async () => {
    if (
      !window.confirm(
        '从媒体库移除《' +
          work.title +
          '》？本地文件会保留，个人笔记和进度将被移除。',
      )
    )
      return;
    try {
      await api.deleteWork(work.id);
      onToast('已从媒体库移除记录（本地原文件不受影响）', 'info');
      onWorkDeleted();
    } catch (e) {
      onToast(String(e), 'error');
    }
  };

  const collectFolderEntries = (
    node: FileTreeNode,
    kind: MediaEntry['kind'],
  ): MediaEntry[] => {
    const res: MediaEntry[] = [];
    const walk = (n: FileTreeNode) => {
      if (n.entry && !n.isDir && n.entry.kind === kind) {
        res.push(n.entry);
      }
      n.children.forEach(walk);
    };
    walk(node);
    return res;
  };

  const renderTreeNode = (node: FileTreeNode, depth: number) => {
    const entry = node.entry;
    if (!entry) return null;

    if (node.isDir) {
      const open = isExpanded(node.virtualPath);
      const folderAudios = collectFolderEntries(node, 'audio');
      const folderImages = collectFolderEntries(node, 'image');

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
            onContextMenu={(e) => {
              const items: ContextMenuItem[] = [
                {
                  id: 'toggle',
                  label: open ? '折叠文件夹' : '展开文件夹',
                  icon: open ? <Folder size={13} /> : <FolderOpen size={13} />,
                  onSelect: () => toggleExpand(node.virtualPath),
                },
              ];
              if (folderAudios.length > 0) {
                items.push({
                  id: 'play-dir',
                  label: `播放此目录 (${folderAudios.length} 轨)`,
                  icon: <Play size={13} />,
                  onSelect: () =>
                    onPlayAudio(work, folderAudios[0], folderAudios, 0),
                });
              }
              if (folderImages.length > 0) {
                items.push({
                  id: 'read-dir',
                  label: `阅读此目录 (${folderImages.length}P)`,
                  icon: <BookOpen size={13} />,
                  onSelect: () => onOpenImageReader(work, folderImages, 0),
                });
              }
              items.push(
                { type: 'separator', id: 'sep' },
                {
                  id: 'copy-name',
                  label: '复制文件夹名',
                  icon: <Copy size={13} />,
                  onSelect: () => {
                    void navigator.clipboard?.writeText(node.name);
                    onToast('已复制名称', 'success');
                  },
                },
              );
              openMenu(e, items);
            }}
          >
            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            {node.isArchiveContainer ? (
              <Archive size={16} color="var(--amber)" />
            ) : open ? (
              <FolderOpen size={16} color="var(--text-secondary)" />
            ) : (
              <Folder size={16} color="var(--text-secondary)" />
            )}
            <span className="tree-row-name" style={{ fontWeight: 600 }}>
              {node.name}
            </span>
            {node.isArchiveContainer && (
              <span className="pill pill-archive">免解压挂载</span>
            )}
            <div className="tree-row-actions">
              {folderAudios.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayAudio(work, folderAudios[0], folderAudios, 0);
                  }}
                >
                  <Play size={12} fill="currentColor" />
                  播放目录 ({folderAudios.length})
                </button>
              )}
              {folderImages.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenImageReader(work, folderImages, 0);
                  }}
                >
                  <BookOpen size={12} />
                  阅读 ({folderImages.length}P)
                </button>
              )}
            </div>
          </div>
          {open && node.children.map((ch) => renderTreeNode(ch, depth + 1))}
        </div>
      );
    }

    const isPlaying = playingFileId === entry.id;
    const handleFileClick = () => {
      if (entry.kind === 'audio') {
        const queue = preferredVersion(audioVersions(work.files), entry.id)
          ?.tracks ?? [entry];
        onPlayAudio(work, entry, queue, entry.lastPosition || 0);
      } else if (entry.kind === 'image') {
        const imgs = getSiblingEntriesByKind(work.files, entry, 'image');
        const idx = Math.max(
          0,
          imgs.findIndex((i) => i.id === entry.id),
        );
        onOpenImageReader(work, imgs, idx);
      } else if (entry.kind === 'pdf') {
        onOpenPdfReader(work, entry);
      } else if (entry.kind === 'text' || entry.kind === 'subtitle') {
        onOpenTextViewer(entry);
      } else if (entry.kind === 'executable') {
        handleLaunchGame();
      }
    };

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
      ) : entry.kind === 'executable' ? (
        <Gamepad2 size={15} color="var(--amber)" />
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
            handleFileClick();
          }
        }}
        onClick={handleFileClick}
        onContextMenu={(e) => {
          const items: ContextMenuItem[] = [
            {
              id: 'open',
              label:
                entry.kind === 'audio'
                  ? '播放音轨'
                  : entry.kind === 'image'
                    ? '打开阅读器'
                    : entry.kind === 'pdf'
                      ? '阅读 PDF'
                      : entry.kind === 'executable'
                        ? '启动程序'
                        : '预览内容',
              icon:
                entry.kind === 'audio' ? (
                  <Play size={13} />
                ) : (
                  <BookOpen size={13} />
                ),
              onSelect: handleFileClick,
            },
          ];
          if (entry.kind === 'audio' && isTauriRuntime()) {
            items.push({
              id: 'mount-sub',
              label: entry.mountedSubtitleName
                ? '更换外挂字幕'
                : '挂载外挂字幕',
              icon: <FileUp size={13} />,
              onSelect: () => void handleMountLocalSubtitle(entry),
            });
            if (entry.mountedSubtitleName) {
              items.push({
                id: 'unmount-sub',
                label: '卸载字幕',
                icon: <Trash2 size={13} />,
                danger: true,
                onSelect: () => void handleUnmountLocalSubtitle(entry),
              });
            }
          }
          if (entry.kind === 'image') {
            items.push({
              id: 'set-cover',
              label: '设为作品封面',
              icon: <ImageIcon size={13} />,
              onSelect: () => void handleSetEntryAsCover(entry.id),
            });
          }
          items.push(
            { type: 'separator', id: 'sep' },
            {
              id: 'copy-name',
              label: '复制文件名',
              icon: <Copy size={13} />,
              onSelect: () => {
                void navigator.clipboard?.writeText(entry.name);
                onToast('已复制文件名', 'success');
              },
            },
          );
          openMenu(e, items);
        }}
      >
        {icon}
        <span className="tree-row-name" title={entry.virtualPath}>
          {entry.name}
        </span>

        <div className="tree-row-meta">
          {entry.archivePath && (
            <span className="mini-tag" title="流式直读归档内文件">
              归档内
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
            <span className="pill pill-sub">已配字幕</span>
          ) : null}
          {entry.audioFormat && <span>{entry.audioFormat}</span>}
          {entry.durationSec ? (
            <span>{formatDuration(entry.durationSec)}</span>
          ) : null}
          {entry.lastPosition > 0 && entry.kind === 'audio' && (
            <span style={{ color: 'var(--amber)' }}>
              续播 {formatDuration(entry.lastPosition)}
            </span>
          )}
          {entry.lastPosition > 1 && entry.kind === 'pdf' && (
            <span style={{ color: 'var(--amber)' }}>
              第 {Math.round(entry.lastPosition)} 页
            </span>
          )}
          <span>{formatBytes(entry.sizeBytes)}</span>
        </div>

        <div className="tree-row-actions">
          {entry.kind === 'audio' && isTauriRuntime() && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                title="为该音轨挂载外部字幕"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleMountLocalSubtitle(entry);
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
                    void handleUnmountLocalSubtitle(entry);
                  }}
                >
                  卸载
                </button>
              )}
            </>
          )}
          {entry.kind === 'image' && (
            <button
              type="button"
              className="btn btn-sm"
              title="将此图片设为作品封面"
              onClick={(e) => {
                e.stopPropagation();
                handleSetEntryAsCover(entry.id);
              }}
            >
              设为封面
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="detail-wrap">
      {/* Top navigation bar */}
      <div className="detail-topbar">
        <button
          id="btn-detail-back"
          type="button"
          className="btn"
          onClick={onBack}
        >
          <ArrowLeft size={15} />
          返回媒体库
        </button>

        <details
          className="manage-work"
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.open = false;
          }}
        >
          <summary aria-label="更多作品操作">
            <Ellipsis size={20} />
          </summary>
          <div
            className="popover-menu"
            onClick={(e) => {
              e.currentTarget.closest('details')!.open = false;
            }}
          >
            {work.workCode && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  api.openExternalUrl(dlsiteWorkUrl(work.workCode!))
                }
              >
                <ExternalLink size={14} />
                DLsite 原页
              </button>
            )}
            <button
              id="btn-scrape-single"
              type="button"
              className="btn"
              disabled={scraping}
              onClick={handleScrape}
            >
              <CloudDownload size={14} />
              {scraping ? '获取中...' : '获取 DLsite 资料'}
            </button>
            <button
              id="btn-edit-metadata"
              type="button"
              className="btn"
              onClick={onEditMetadata}
            >
              <Edit3 size={14} />
              编辑元数据
            </button>
            <button type="button" className="btn" onClick={handleRevealFolder}>
              <FolderOpen size={14} />
              打开目录
            </button>
            <button
              type="button"
              className="btn btn-danger btn-icon"
              title="从媒体库移除记录（不删除原文件）"
              onClick={handleDeleteWork}
            >
              <Trash2 size={14} />
              移除作品
            </button>
          </div>
        </details>
      </div>

      {/* Editorial Hero */}
      <section className="detail-hero">
        <div className="detail-cover-box">
          <div className="detail-cover-frame">
            {work.coverUrl ? (
              <img src={work.coverUrl} alt={work.title} />
            ) : (
              <div className="work-cover-placeholder">
                <div className="work-cover-placeholder-code">
                  {work.workCode || 'LOCAL'}
                </div>
                <div>暂无封面，可获取 DLsite 资料或在文件树中指定图片</div>
              </div>
            )}
          </div>
        </div>

        <div className="detail-info">
          <div className="detail-badges">
            {work.workCode ? (
              <span className="pill pill-code">{work.workCode}</span>
            ) : (
              <span className="pill pill-local">纯本地作品</span>
            )}
            <span className="pill pill-type">
              {workTypeLabel(work.workType)}
            </span>
            {work.isArchive && (
              <span className="pill pill-archive">
                <Archive size={11} />
                {(work.archiveFormat || 'ZIP').toUpperCase()} 免解压直读
              </span>
            )}
            {work.hasSubtitles && (
              <span className="pill pill-sub">
                <Captions size={11} />
                含字幕
              </span>
            )}
            <span className="mini-tag">{ageRatingLabel(work.ageRating)}</span>
            {work.releaseDate && (
              <span
                className="mini-tag"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {work.releaseDate}
              </span>
            )}
          </div>

          {editingTitle ? (
            <form
              className="detail-title-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveTitle();
              }}
            >
              <input
                type="text"
                className="text-input detail-title-input"
                value={titleDraft}
                disabled={savingTitle}
                autoFocus
                aria-label="编辑作品标题"
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingTitle(false);
                    setTitleDraft(work.title);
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
                  setTitleDraft(work.title);
                }}
              >
                <X size={13} />
                取消
              </button>
            </form>
          ) : (
            <div className="detail-title-row">
              <h1 className="detail-title">{work.title}</h1>
              <button
                type="button"
                className="detail-title-edit-btn"
                title="编辑标题"
                aria-label="编辑标题"
                onClick={startEditTitle}
              >
                <Pencil size={14} />
              </button>
            </div>
          )}

          {(work.titleLocked ||
            (work.originalTitle && work.originalTitle !== work.title)) && (
            <div className="detail-original-title-row">
              <span>
                {work.originalTitle && work.originalTitle !== work.title
                  ? `原标题：${work.originalTitle}`
                  : '已自定义标题（已锁定）'}
              </span>
              {work.titleLocked && (
                <button
                  type="button"
                  className="detail-restore-title-btn"
                  disabled={savingTitle}
                  onClick={() => void handleRestoreTitle()}
                >
                  <RotateCcw size={12} />
                  恢复原标题
                </button>
              )}
            </div>
          )}

          <div className="detail-meta-grid">
            {work.circleName && (
              <div className="meta-row">
                <span className="meta-label">社团</span>
                <div className="meta-values">
                  <button
                    type="button"
                    className="clickable-pill"
                    onClick={() => onFilterByFacet('circle', work.circleName!)}
                  >
                    {work.circleName}
                  </button>
                </div>
              </div>
            )}

            {work.cvs.length > 0 && (
              <div className="meta-row">
                <span className="meta-label">声优 CV</span>
                <div className="meta-values">
                  {work.cvs.map((cv) => (
                    <button
                      key={cv}
                      type="button"
                      className="clickable-pill cv"
                      onClick={() => onFilterByFacet('cv', cv)}
                    >
                      {cv}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {work.tags.length > 0 && (
              <div className="meta-row">
                <span className="meta-label">标签</span>
                <div className="meta-values">
                  {work.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="clickable-pill"
                      onClick={() => onFilterByFacet('tag', tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Primary Action & Personal Rating / Status / Collections */}
          <div className="detail-controls-bar">
            <button
              id="btn-detail-primary-action"
              type="button"
              className="btn btn-primary"
              onClick={handlePrimaryPlay}
            >
              {game ? (
                <>
                  <Rocket size={16} />
                  启动游戏
                </>
              ) : album.resume && !visual ? (
                <>
                  <Play size={15} fill="currentColor" />
                  {album.resume.id === work.lastTrackId ? '继续播放' : '播放'}
                </>
              ) : pdfFiles.length || imageFiles.length ? (
                <>
                  <BookOpen size={16} />
                  {work.lastTrackId ? '继续阅读' : '开始阅读'}
                </>
              ) : (
                '查看文件'
              )}
            </button>

            <FavoriteButton work={work} withText className="btn" />

            {/* Collections Popover */}
            <div className="popover-wrap">
              <button
                type="button"
                className="btn"
                onClick={() => setCollectionMenuOpen((v) => !v)}
              >
                <Bookmark size={14} />
                收藏夹 ({work.collections.length})
              </button>
              {collectionMenuOpen && (
                <div className="popover-menu">
                  {collections.length === 0 ? (
                    <div
                      style={{
                        padding: '8px 10px',
                        fontSize: '12px',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      请先在左侧栏新建收藏夹
                    </div>
                  ) : (
                    collections.map((col) => {
                      const active = work.collections.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          className={`popover-option ${active ? 'active' : ''}`}
                          onClick={() => handleToggleCollection(col.id)}
                        >
                          <span
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                            }}
                          >
                            <span
                              className="collection-dot"
                              style={{ background: col.color }}
                            />
                            {col.name}
                          </span>
                          {active && <Check size={14} />}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="album-tabs">
        {album.tracks.length > 0 && (
          <button
            aria-pressed={activeTab === 'tracks'}
            onClick={() => setActiveTab('tracks')}
          >
            音轨
          </button>
        )}
        <button
          aria-pressed={activeTab === 'about'}
          onClick={() => setActiveTab('about')}
        >
          作品介绍
        </button>
        {(imageFiles.length > 0 || work.sampleImages.length > 0) && (
          <button
            aria-pressed={activeTab === 'gallery'}
            onClick={() => setActiveTab('gallery')}
          >
            {visual ? '页面' : '图集'}
          </button>
        )}
        <button
          aria-pressed={activeTab === 'files'}
          onClick={() => setActiveTab('files')}
        >
          文件
        </button>
        <button
          aria-pressed={activeTab === 'notes'}
          onClick={() => setActiveTab('notes')}
        >
          {game ? '启动与笔记' : '笔记'}
        </button>
      </div>
      {activeTab === 'tracks' && (
        <AlbumTracks
          album={album}
          playingId={playingFileId}
          files={work.files}
          onPlay={(t) => onPlayAudio(work, t, album.tracks, t.lastPosition)}
          onSubtitles={
            isTauriRuntime() ? handleBatchMountLocalFolder : undefined
          }
          onMore={(e, t) =>
            openMenu(e, [
              {
                id: 'play',
                label: '从头播放',
                onSelect: () => onPlayAudio(work, t, album.tracks, 0),
              },
              {
                id: 'mount',
                label: '挂载字幕',
                onSelect: () => void handleMountLocalSubtitle(t),
              },
              ...(t.mountedSubtitlePath
                ? [
                    {
                      id: 'unmount',
                      label: '解除挂载',
                      onSelect: () => void handleUnmountLocalSubtitle(t),
                    },
                  ]
                : []),
              {
                id: 'tree',
                label: '查看文件',
                onSelect: () => setActiveTab('files'),
              },
            ])
          }
        />
      )}
      {activeTab === 'about' && (
        <section className="album-about">
          <p>{work.description || '暂无作品简介'}</p>
          <p>
            {work.illustrators.length > 0 &&
              '插画 · ' + work.illustrators.join('、')}
            　
            {work.scenarios.length > 0 && '剧本 · ' + work.scenarios.join('、')}
          </p>
          <p>
            {formatBytes(work.totalSizeBytes)} · 播放或打开 {work.playCount} 次
          </p>
        </section>
      )}

      {/* Tab 1: Virtual File & Archive Tree */}
      {activeTab === 'files' && (
        <div className="tree-panel">
          <div className="tree-toolbar">
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {(
                [
                  ['all', '全部文件'],
                  ['audio', `音声 (${audioFiles.length})`],
                  [
                    'visual',
                    `漫画/PDF (${imageFiles.length + pdfFiles.length})`,
                  ],
                  ['subtitle', '字幕'],
                  ['text', '文档/说明'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`chip ${fileFilter === key && audioFmtFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => {
                    setFileFilter(key);
                    setAudioFmtFilter('ALL');
                  }}
                >
                  {label}
                </button>
              ))}

              {audioFormats.length > 1 &&
                audioFormats.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    className={`chip ${audioFmtFilter === fmt ? 'active' : ''}`}
                    style={{ fontFamily: 'var(--font-mono)' }}
                    onClick={() => {
                      setFileFilter('audio');
                      setAudioFmtFilter((cur) => (cur === fmt ? 'ALL' : fmt));
                    }}
                  >
                    {fmt}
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
              {dirPaths.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={toggleExpandAll}
                >
                  {allDirsExpanded ? '全部折叠' : '全部展开'}
                </button>
              )}
              {isTauriRuntime() && audioFiles.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleBatchMountLocalFolder()}
                >
                  <FolderUp size={13} />
                  挂载字幕文件夹
                </button>
              )}
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '11.5px',
                  color: 'var(--text-tertiary)',
                }}
              >
                {work.sourcePath}
              </span>
            </div>
          </div>

          <div className="tree-list">
            {treeNodes.length === 0 ? (
              <div
                style={{
                  padding: '32px',
                  textAlign: 'center',
                  color: 'var(--text-tertiary)',
                }}
              >
                当前筛选条件下没有匹配的文件。
              </div>
            ) : (
              treeNodes.map((n) => renderTreeNode(n, 0))
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Gallery / Samples */}
      {activeTab === 'gallery' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {imageFiles.length > 0 && (
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '10px',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '14.5px' }}>
                  本地 / 压缩包内图片 ({imageFiles.length})
                </h3>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    onOpenImageReader(
                      work,
                      imageFiles,
                      imageResumeIndex(imageFiles, work.lastTrackId),
                    )
                  }
                >
                  <BookOpen size={13} />
                  进入全屏漫画阅读器
                </button>
              </div>
              <div className="sample-grid">
                {imageFiles.slice(0, 24).map((img, idx) => (
                  <div
                    key={img.id}
                    className="sample-card"
                    onClick={() => onOpenImageReader(work, imageFiles, idx)}
                  >
                    {img.mediaUrl && (
                      <img src={img.mediaUrl} alt={img.name} loading="lazy" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {work.sampleImages.length > 0 && (
            <div>
              <h3 style={{ margin: '0 0 10px', fontSize: '14.5px' }}>
                DLsite 作品预览图 ({work.sampleImages.length})
              </h3>
              <div className="sample-grid">
                {work.sampleImages.map((src, idx) => (
                  <div key={idx} className="sample-card">
                    <img src={src} alt={`Sample ${idx + 1}`} loading="lazy" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Game Launch & Personal Notes */}
      {activeTab === 'notes' && (
        <div className="notes-panel">
          <div className="panel-card">
            <h3>评分与进度</h3>
            {/* Star Rating */}
            <div className="star-picker" aria-label="个人评分">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  className={`star-btn ${work.userRating >= star ? 'filled' : ''}`}
                  title={`${star} 星`}
                  onClick={() => handleSetRating(star)}
                >
                  <Star
                    size={16}
                    fill={work.userRating >= star ? 'currentColor' : 'none'}
                  />
                </button>
              ))}
            </div>

            {/* Progress Status Selector */}
            <select
              aria-label="进度状态"
              className="select-control"
              value={work.progressStatus}
              onChange={(e) =>
                handleSetStatus(e.target.value as ProgressStatus)
              }
            >
              {STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  状态：{progressStatusLabel(st)}
                </option>
              ))}
            </select>
            <h3>{game ? '启动目标与归档信息' : '本地文件'}</h3>
            <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              本地位置：
              <code
                style={{
                  fontFamily: 'var(--font-mono)',
                  wordBreak: 'break-all',
                }}
              >
                {work.sourcePath}
              </code>
            </div>

            {exeFiles.length > 0 ? (
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                <div
                  style={{ fontSize: '12.5px', color: 'var(--text-tertiary)' }}
                >
                  检测到 {exeFiles.length} 个可执行文件：
                </div>
                {exeFiles.map((exe) => (
                  <div
                    key={exe.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '8px 10px',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '12px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {exe.virtualPath}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => handleLaunchGame()}
                    >
                      <Rocket size={13} />
                      启动
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div
                style={{ fontSize: '12.5px', color: 'var(--text-tertiary)' }}
              >
                未检测到独立可执行文件，仍可直接打开作品所在文件夹或归档。
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleLaunchGame()}
              >
                <Rocket size={14} />
                外部打开 / 启动作品
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleRevealFolder}
              >
                <FolderOpen size={14} />
                在文件管理器中定位
              </button>
            </div>
          </div>

          <div className="panel-card">
            <h3>个人笔记 / 听后感 / 攻略备忘</h3>
            <textarea
              className="textarea-field"
              placeholder="记录喜欢的声优段落时间戳、高能章节、游戏攻略要点或个人评价..."
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={savingNotes}
                onClick={handleSaveNotes}
              >
                {savingNotes ? '保存中...' : '保存笔记'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
