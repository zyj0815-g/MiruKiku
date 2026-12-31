import { CloudDownload, FolderSync, RefreshCw, X } from 'lucide-react';
import { api } from '../api/bridge';
import type { DownloadTaskState, MetadataFetchProgress } from '../types';
import { formatBytes, running } from '../utils/format';

const status = {
  queued: '等待中',
  resolving: '解析中',
  downloading: '下载中',
  scanning: '扫描入库',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
};
export function TaskCenter({
  tasks,
  progress,
  onMedia,
  onPurchases,
  onStop,
  onStart,
  onError,
  onDownloads,
}: {
  tasks: DownloadTaskState[];
  progress: MetadataFetchProgress | null;
  onMedia: () => void;
  onPurchases: () => void;
  onStop: () => void;
  onStart: () => void;
  onError: (s: string) => void;
  onDownloads: (tasks: DownloadTaskState[]) => void;
}) {
  async function refresh(code?: string) {
    try {
      if (code) await api.dlsiteCancelDownload(code);
      onDownloads(await api.dlsiteListDownloads());
    } catch (e) {
      onError(String(e));
    }
  }
  return (
    <div className="jobs">
      <section>
        <div>
          <h3>媒体扫描与资料获取</h3>
          <p>
            {progress?.running
              ? [
                  progress.currentTitle,
                  progress.completed + ' / ' + progress.total,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '待获取 ' + (progress?.unfetchedRemaining ?? 0) + ' 部'}
          </p>
          {progress?.running && (
            <progress value={progress.completed} max={progress.total || 1} />
          )}
        </div>
        <button className="btn" onClick={onMedia}>
          <FolderSync size={15} />
          目录与扫描
        </button>
        <button className="btn" onClick={progress?.running ? onStop : onStart}>
          {progress?.running ? '停止获取' : '获取资料'}
        </button>
      </section>
      <section>
        <h3>下载任务</h3>
        <button className="btn" onClick={() => void refresh()}>
          <RefreshCw size={14} />
          刷新
        </button>
      </section>
      {tasks.length === 0 && (
        <div className="empty-state">
          <CloudDownload size={32} />
          <p>暂时没有下载任务</p>
          <button className="btn" onClick={onPurchases}>
            浏览 DLsite 已购
          </button>
        </div>
      )}
      {tasks.map((t) => (
        <section key={t.workCode}>
          <div>
            <strong>{t.title || t.workCode}</strong>
            <p>
              {[
                t.workCode,
                t.error || t.currentFile,
                formatBytes(t.downloadedBytes),
                t.speedBps > 0 && formatBytes(t.speedBps) + '/s',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {running(t) && (
              <progress
                value={t.totalBytes ? t.downloadedBytes : undefined}
                max={t.totalBytes || 1}
              />
            )}
          </div>
          {status[t.status]}
          {running(t) && (
            <button className="btn" onClick={() => void refresh(t.workCode)}>
              <X size={14} />
              取消下载
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
