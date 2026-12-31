import { useDialogFocus } from '../hooks/useDialogFocus';
import { FileText, X } from 'lucide-react';
import type { TextPreview } from '../types';

interface TextViewerModalProps {
  preview: TextPreview;
  onClose: () => void;
}

export function TextViewerModal({ preview, onClose }: TextViewerModalProps) {
  const dialog = useDialogFocus({ onEscape: onClose });
  return (
    <div
      className="modal-backdrop"
      ref={dialog} tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={preview.fileName}
      onClick={onClose}
    >
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileText size={16} color="var(--accent)" />
            <h2>{preview.fileName}</h2>
            <span className="mini-tag" style={{ fontFamily: 'var(--font-mono)' }}>
              {preview.encoding}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon sm" aria-label="关闭"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <pre className="text-preview-pre">{preview.content}</pre>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
