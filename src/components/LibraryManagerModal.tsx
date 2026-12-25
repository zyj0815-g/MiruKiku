import {
  CloudDownload,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { api, isTauriRuntime, pickDirectoryPath } from '../api/bridge';
import type {
  BatchScrapeReport,
  LibraryRoot,
  ScanReport,
} from '../types';

interface LibraryManagerModalProps {
  roots: LibraryRoot[];
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

export function LibraryManagerModal({
  roots,
  onRefreshAll,
  onToast,
  onClose,
}: LibraryManagerModalProps) {
  const [manualPath, setManualPath] = useState('');
  const [manualName, setManualName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [scanReports, setScanReports] = useState<ScanReport[]>([]);
  const [scrapeReport, setScrapeReport] = useState<BatchScrapeReport | null>(
    null,
  );

  const handlePickFolder = async () => {
    const picked = await pickDirectoryPath();
    if (picked) {
      setManualPath(picked);
    }
  };

  const handleAddRoot = async () => {
    const p = manualPath.trim();
    if (!p) return;
    setBusy('add');
    try {
      const root = await api.addLibraryRoot(p, manualName.trim() || undefined);
      setManualPath('');
      setManualName('');
      onToast(`已添加媒体目录：${root.name}`, 'success');
      const report = await api.scanLibraryRoot(root.id);
      setScanReports([report]);
      await onRefreshAll();
      onToast(
        `扫描完成：新增 ${report.worksAdded} 部，更新 ${report.worksUpdated} 部（含 ${report.archivesIndexed} 个压缩包）`,
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleScanRoot = async (rootId: number) => {
    setBusy(`scan-${rootId}`);
    try {
      const report = await api.scanLibraryRoot(rootId);
      setScanReports([report]);
      await onRefreshAll();
      onToast(
        `扫描完成：新增 ${report.worksAdded}、更新 ${report.worksUpdated}、索引 ${report.filesIndexed} 个文件`,
        'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleScanAll = async () => {
    setBusy('scan-all');
    try {
      const reports = await api.scanAllLibraries();
      setScanReports(reports);
      await onRefreshAll();
      const added = reports.reduce((s, r) => s + r.worksAdded, 0);
      const updated = reports.reduce((s, r) => s + r.worksUpdated, 0);
      onToast(`全部扫描完成：新增 ${added} 部，更新 ${updated} 部`, 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveRoot = async (root: LibraryRoot) => {
    setBusy(`del-${root.id}`);
    try {
      await api.removeLibraryRoot(root.id);
      await onRefreshAll();
      onToast(`已移除目录：${root.name}`, 'info');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleBatchScrape = async () => {
    setBusy('scrape');
    setScrapeReport(null);
    try {
      const report = await api.batchScrapeUnscraped();
      setScrapeReport(report);
      await onRefreshAll();
      onToast(
        `批量刮削结束：成功 ${report.succeeded}/${report.total}，失败 ${report.failed}`,
        report.failed > 0 ? 'info' : 'success',
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>媒体库目录扫描 &amp; DLsite 批量刮削</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon sm"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Add Root Form */}
          <div className="panel-card" style={{ padding: '14px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600 }}>
              添加本地磁盘目录（自动识别文件夹与未解压 ZIP / CBZ / 7z 归档）
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <input
                id="input-library-path"
                type="text"
                className="text-input"
                style={{ flex: 2, minWidth: '240px' }}
                placeholder="输入或选择本地作品根目录路径..."
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                style={{ flex: 1, minWidth: '140px' }}
                placeholder="显示名称（可选）"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
              />
              {isTauriRuntime() && (
                <button
                  type="button"
                  className="btn"
                  onClick={handlePickFolder}
                >
                  <FolderOpen size={15} />
                  浏览
                </button>
              )}
              <button
                id="btn-add-library-root"
                type="button"
                className="btn btn-primary"
                disabled={busy !== null || !manualPath.trim()}
                onClick={handleAddRoot}
              >
                <FolderPlus size={15} />
                {busy === 'add' ? '扫描入库中...' : '添加并扫描'}
              </button>
            </div>
          </div>

          {/* Configured Roots List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span style={{ fontSize: '13px', fontWeight: 600 }}>
                已关联目录 ({roots.length})
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy !== null || roots.length === 0}
                  onClick={handleScanAll}
                >
                  <RefreshCw size={13} />
                  {busy === 'scan-all' ? '正在扫描...' : '全部重新扫描'}
                </button>
                <button
                  id="btn-batch-scrape"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy !== null}
                  onClick={handleBatchScrape}
                >
                  <CloudDownload size={13} />
                  {busy === 'scrape' ? '批量刮削中...' : '批量刮削未补全的 RJ/BJ/VJ 作品'}
                </button>
              </div>
            </div>

            {roots.length === 0 ? (
              <div
                style={{
                  padding: '24px',
                  textAlign: 'center',
                  color: 'var(--text-tertiary)',
                  border: '1px dashed var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                尚未添加任何本地媒体目录，请在上方添加存放 DLsite 作品或本地音声/漫画/游戏的文件夹。
              </div>
            ) : (
              roots.map((r) => (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '10px 14px',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '13.5px' }}>
                      {r.name}{' '}
                      <span className="nav-count">{r.workCount} 部作品</span>
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '11.5px',
                        color: 'var(--text-tertiary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {r.path}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy !== null}
                      onClick={() => handleScanRoot(r.id)}
                    >
                      <RefreshCw size={13} />
                      {busy === `scan-${r.id}` ? '扫描中...' : '扫描'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-icon sm"
                      title="移除此目录（不会删除硬盘原文件）"
                      disabled={busy !== null}
                      onClick={() => handleRemoveRoot(r)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Scan Reports */}
          {scanReports.length > 0 && (
            <div className="panel-card" style={{ padding: '12px 14px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 600 }}>
                最近扫描结果
              </div>
              {scanReports.map((rep) => (
                <div
                  key={rep.rootId}
                  style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}
                >
                  目录 <code style={{ fontFamily: 'var(--font-mono)' }}>{rep.rootPath}</code>：
                  新增 <strong>{rep.worksAdded}</strong> 部 · 更新{' '}
                  <strong>{rep.worksUpdated}</strong> 部 · 共索引{' '}
                  <strong>{rep.filesIndexed}</strong> 个文件（含{' '}
                  <strong>{rep.archivesIndexed}</strong> 个免解压归档）
                  {rep.errors.length > 0 && (
                    <div style={{ color: 'var(--danger)', marginTop: '4px' }}>
                      {rep.errors.slice(0, 3).join('；')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Scrape Report */}
          {scrapeReport && (
            <div className="panel-card" style={{ padding: '12px 14px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 600 }}>
                DLsite 刮削结果：成功 {scrapeReport.succeeded} /{' '}
                {scrapeReport.total}
              </div>
              <div
                style={{
                  maxHeight: '140px',
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  fontSize: '12px',
                }}
              >
                {scrapeReport.results.map((item) => (
                  <div
                    key={item.workId}
                    style={{
                      color: item.success ? 'var(--sage)' : 'var(--danger)',
                    }}
                  >
                    <code style={{ fontFamily: 'var(--font-mono)' }}>
                      {item.workCode}
                    </code>{' '}
                    — {item.message}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
