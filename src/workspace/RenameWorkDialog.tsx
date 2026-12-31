import { RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api/bridge';
import type { WorkDetail } from '../types';
import type { Notify } from './useToasts';

export type RenameTarget = {
  title: string;
  originalTitle?: string | null;
  titleLocked?: boolean;
} & ({ kind: 'local'; workId: number } | { kind: 'cloud'; workCode: string });

interface RenameWorkDialogProps {
  target: RenameTarget;
  onClose: () => void;
  onUpdated: (work: WorkDetail) => void;
  refreshAll: () => Promise<void>;
  pushToast: Notify;
}

export function RenameWorkDialog({
  target,
  onClose,
  onUpdated,
  refreshAll,
  pushToast,
}: RenameWorkDialogProps) {
  const [renameDraft, setRenameDraft] = useState(target.title);
  const [renameSaving, setRenameSaving] = useState(false);

  const handleSubmitRename = async (overrideNull = false) => {
    const nextValue = overrideNull ? null : renameDraft.trim();
    if (!overrideNull && !nextValue) {
      pushToast('标题不能为空', 'error');
      return;
    }
    setRenameSaving(true);
    try {
      if (target.kind === 'local') {
        const updated = await api.updateWorkTitle(target.workId, nextValue);
        onUpdated(updated);
      } else {
        await api.updateDlsitePurchaseTitle(target.workCode, nextValue);
      }
      await refreshAll();
      onClose();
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

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!renameSaving) onClose();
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
            onClick={() => onClose()}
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
                  if (!renameSaving) onClose();
                }
              }}
            />
            {(target.titleLocked ||
              (target.originalTitle &&
                target.originalTitle !== target.title)) && (
              <div
                style={{
                  fontSize: '12px',
                  color: 'var(--text-tertiary)',
                  lineHeight: 1.45,
                }}
              >
                {target.originalTitle && target.originalTitle !== target.title
                  ? `原标题：${target.originalTitle}`
                  : '已自定义标题并锁定（后续自动获取不会覆盖）'}
              </div>
            )}
          </div>
          <div
            className="modal-footer"
            style={{ justifyContent: 'space-between' }}
          >
            <div>
              {target.titleLocked && (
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
                onClick={() => onClose()}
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
  );
}
