import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/bridge';
import type {
  DlsiteAccountStatus,
  DownloadTaskState,
  MetadataFetchProgress,
} from '../types';
import type { Notify } from './useToasts';
import { useTauriEvent } from './useTauriEvent';

export function useDlsiteEvents(
  refreshAll: () => Promise<void>,
  pushToast: Notify,
) {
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
  const prevFetchRunningRef = useRef(false);
  const lastFetchRefreshCompletedRef = useRef(0);

  const onDownloadStarted = useCallback((task: DownloadTaskState) => {
    setDlsiteDownloads((prev) => ({ ...prev, [task.workCode]: task }));
  }, []);

  useEffect(() => {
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
  }, []);

  useTauriEvent<DlsiteAccountStatus>('dlsite:auth-updated', (status) => {
    setDlsiteAccount(status);
    if (status.loggedIn) {
      pushToast('DLsite 登录成功，可前往「DLsite 已购」同步作品', 'success');
    }
  });

  useTauriEvent<DownloadTaskState>('dlsite:download-progress', (task) => {
    onDownloadStarted(task);
    if (task.status === 'completed') {
      pushToast(`下载并入库完成：${task.workCode}`, 'success');
      void refreshAll();
    } else if (task.status === 'failed') {
      pushToast(
        `下载失败 ${task.workCode}：${task.error || '未知错误'}`,
        'error',
      );
    }
  });

  useTauriEvent<MetadataFetchProgress>(
    'metadata:fetch-progress',
    (progress) => {
      setMetadataProgress(progress);
      const wasRunning = prevFetchRunningRef.current;
      prevFetchRunningRef.current = progress.running;

      if (progress.running) {
        if (progress.completed - lastFetchRefreshCompletedRef.current >= 5) {
          lastFetchRefreshCompletedRef.current = progress.completed;
          void refreshAll();
        }
      } else if (wasRunning) {
        lastFetchRefreshCompletedRef.current = 0;
        void refreshAll();
        if (progress.cancelled) {
          pushToast(
            `已停止获取 DLsite 资料（已完成 ${progress.completed}/${progress.total}，成功 ${progress.succeeded}）`,
            'info',
          );
        } else if (progress.total > 0) {
          pushToast(
            `DLsite 资料获取完成：成功 ${progress.succeeded}，失败 ${progress.failed}`,
            progress.failed > 0 && progress.succeeded === 0
              ? 'error'
              : 'success',
          );
        }
      }
    },
  );

  const handleStartMetadataFetch = useCallback(async () => {
    try {
      const progress = await api.startMetadataFetchQueue(true);
      setMetadataProgress(progress);
      prevFetchRunningRef.current = progress.running;
      lastFetchRefreshCompletedRef.current = 0;
      if (progress.total > 0) {
        pushToast(
          `已启动获取 DLsite 资料（共 ${progress.total} 部作品）`,
          'info',
        );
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

  return {
    metadataProgress,
    dlsiteAccount,
    setDlsiteAccount,
    dlsiteDownloads,
    onDownloadStarted,
    handleStartMetadataFetch,
    handleCancelMetadataFetch,
  };
}
