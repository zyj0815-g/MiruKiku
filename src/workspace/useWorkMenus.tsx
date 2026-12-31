import {
  Bookmark,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Pencil,
  Play,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../api/bridge';
import {
  useContextMenu,
  type ContextMenuItem,
} from '../components/ContextMenu';
import type {
  Collection,
  DlsitePurchasedWork,
  DownloadTaskState,
  WorkDetail,
  WorkSummary,
} from '../types';
import { dlsiteWorkUrl } from '../utils/format';
import type { RenameTarget } from './RenameWorkDialog';
import type { Notify } from './useToasts';

interface WorkMenuOptions {
  collections: Collection[];
  downloadDir: string;
  handleQuickAction: (work: WorkSummary) => Promise<void>;
  handleOpenWork: (work: WorkSummary) => void;
  handleOpenCloudWork: (code: string) => void;
  onOpenLocalWork: (id: number) => void;
  onUpdated: (work: WorkDetail) => void;
  onDeleted: (id: number) => void;
  onDownloadStarted: (task: DownloadTaskState) => void;
  openRenameDialog: (target: RenameTarget) => void;
  refreshAll: () => Promise<void>;
  pushToast: Notify;
}

export function useWorkMenus({
  collections,
  downloadDir,
  handleQuickAction,
  handleOpenWork,
  handleOpenCloudWork,
  onOpenLocalWork,
  onUpdated,
  onDeleted,
  onDownloadStarted,
  openRenameDialog,
  refreshAll,
  pushToast,
}: WorkMenuOptions) {
  const { openMenu } = useContextMenu();

  function copyText(text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    pushToast(`已复制${label}`, 'success');
  }

  async function download(code: string) {
    try {
      const task = await api.dlsiteStartDownload(
        code,
        downloadDir.trim() || undefined,
      );
      onDownloadStarted(task);
      pushToast(`已开始下载 ${task.workCode}`, 'success');
    } catch (err) {
      pushToast(String(err), 'error');
    }
  }

  const handleWorkContextMenu = (e: React.MouseEvent, work: WorkSummary) => {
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
              onUpdated(updated);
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
                      inCol ? `已移出「${col.name}」` : `已加入「${col.name}」`,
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
        onSelect: () => void download(work.workCode!),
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
                onDeleted(work.id);
                void refreshAll();
                pushToast('已从媒体库移除记录', 'info');
              })
              .catch((err) => pushToast(String(err), 'error'));
          },
        },
      );
    }

    openMenu(e, items);
  };

  const handlePurchaseContextMenu = (
    e: React.MouseEvent,
    purchase: DlsitePurchasedWork,
  ) => {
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
              onOpenLocalWork(purchase.localWorkId!);
            },
          }
        : {
            id: 'download',
            label: '下载到本地媒体库',
            icon: <Download size={13} />,
            onSelect: () => void download(purchase.workCode),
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
  };

  return { handleWorkContextMenu, handlePurchaseContextMenu };
}
