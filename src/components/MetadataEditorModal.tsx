import { useDialogFocus } from '../hooks/useDialogFocus';
import { ImagePlus, X } from 'lucide-react';
import { useState } from 'react';
import { api, isTauriRuntime, pickImagePath } from '../api/bridge';
import type {
  AgeRating,
  ProgressStatus,
  SourceType,
  WorkDetail,
  WorkType,
} from '../types';

interface MetadataEditorModalProps {
  work: WorkDetail;
  onSaved: (updated: WorkDetail) => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,，、;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function MetadataEditorModal({
  work,
  onSaved,
  onToast,
  onClose,
}: MetadataEditorModalProps) {
  const dialog = useDialogFocus({ initial: 'input', onEscape: onClose });
  const [title, setTitle] = useState(work.title);
  const [workCode, setWorkCode] = useState(work.workCode || '');
  const [sourceType, setSourceType] = useState<SourceType>(work.sourceType);
  const [workType, setWorkType] = useState<WorkType>(work.workType);
  const [circleName, setCircleName] = useState(work.circleName || '');
  const [seriesName, setSeriesName] = useState(work.seriesName || '');
  const [ageRating, setAgeRating] = useState<AgeRating>(work.ageRating);
  const [releaseDate, setReleaseDate] = useState(work.releaseDate || '');
  const [progressStatus, setProgressStatus] = useState<ProgressStatus>(
    work.progressStatus,
  );
  const [cvsText, setCvsText] = useState(work.cvs.join(', '));
  const [tagsText, setTagsText] = useState(work.tags.join(', '));
  const [illustratorsText, setIllustratorsText] = useState(
    work.illustrators.join(', '),
  );
  const [scenariosText, setScenariosText] = useState(work.scenarios.join(', '));
  const [description, setDescription] = useState(work.description || '');
  const [saving, setSaving] = useState(false);

  const handlePickCover = async () => {
    const picked = await pickImagePath();
    if (!picked) return;
    try {
      const updated = await api.setWorkCoverFromFile(work.id, picked);
      onSaved(updated);
      onToast('已更新作品封面', 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleSubmit = async () => {
    if (!title.trim()) {
      onToast('作品标题不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.updateWorkMetadata(work.id, {
        title: title.trim(),
        workCode: workCode.trim().toUpperCase(),
        sourceType,
        workType,
        circleName: circleName.trim(),
        seriesName: seriesName.trim(),
        ageRating,
        releaseDate: releaseDate.trim(),
        progressStatus,
        description,
        cvs: splitCsv(cvsText),
        tags: splitCsv(tagsText),
        illustrators: splitCsv(illustratorsText),
        scenarios: splitCsv(scenariosText),
      });
      onSaved(updated);
      onToast('已保存作品元数据', 'success');
      onClose();
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="编辑作品元数据" tabIndex={-1} className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>编辑作品元数据</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon sm" aria-label="关闭"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid">
            <div className="form-field full">
              <label htmlFor="edit-title">作品标题</label>
              <input
                id="edit-title"
                type="text"
                className="text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-code">DLsite 编号 (RJ / BJ / VJ，可选)</label>
              <input
                id="edit-code"
                type="text"
                className="text-input"
                placeholder="例如 RJ01234567"
                value={workCode}
                onChange={(e) => setWorkCode(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-type">作品类别</label>
              <select
                id="edit-type"
                className="select-control"
                value={workType}
                onChange={(e) => setWorkType(e.target.value as WorkType)}
              >
                <option value="audio">音声 / ASMR</option>
                <option value="comic">漫画 / CG / PDF</option>
                <option value="game">游戏 / 归档</option>
                <option value="mixed">综合作品</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="edit-source">来源标记</label>
              <select
                id="edit-source"
                className="select-control"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as SourceType)}
              >
                <option value="dlsite">DLsite 作品</option>
                <option value="local">纯本地作品</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="edit-circle">社团 / 制作方</label>
              <input
                id="edit-circle"
                type="text"
                className="text-input"
                value={circleName}
                onChange={(e) => setCircleName(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-series">所属系列</label>
              <input
                id="edit-series"
                type="text"
                className="text-input"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-date">发售 / 创建日期</label>
              <input
                id="edit-date"
                type="text"
                className="text-input"
                placeholder="YYYY-MM-DD"
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-age">年龄分级</label>
              <select
                id="edit-age"
                className="select-control"
                value={ageRating}
                onChange={(e) => setAgeRating(e.target.value as AgeRating)}
              >
                <option value="all">全年龄</option>
                <option value="r15">R-15</option>
                <option value="r18">R-18</option>
                <option value="unknown">未分级</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="edit-status">听过 / 进度状态</label>
              <select
                id="edit-status"
                className="select-control"
                value={progressStatus}
                onChange={(e) =>
                  setProgressStatus(e.target.value as ProgressStatus)
                }
              >
                <option value="unplayed">未开始</option>
                <option value="in_progress">进行中</option>
                <option value="completed">已完成</option>
                <option value="on_hold">搁置中</option>
                <option value="wishlist">想听 / 收藏</option>
              </select>
            </div>

            <div className="form-field full">
              <label htmlFor="edit-cvs">声优 CV（逗号或顿号分隔）</label>
              <input
                id="edit-cvs"
                type="text"
                className="text-input"
                placeholder="例如 花守ゆみ, 日高里菜"
                value={cvsText}
                onChange={(e) => setCvsText(e.target.value)}
              />
            </div>

            <div className="form-field full">
              <label htmlFor="edit-tags">标签 Tags（逗号或顿号分隔）</label>
              <input
                id="edit-tags"
                type="text"
                className="text-input"
                placeholder="例如 耳かき, バイノーラル, 治愈, 雨声"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-ill">插画 / 画师</label>
              <input
                id="edit-ill"
                type="text"
                className="text-input"
                value={illustratorsText}
                onChange={(e) => setIllustratorsText(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="edit-sc">剧本 / 编剧</label>
              <input
                id="edit-sc"
                type="text"
                className="text-input"
                value={scenariosText}
                onChange={(e) => setScenariosText(e.target.value)}
              />
            </div>

            <div className="form-field full">
              <label htmlFor="edit-desc">作品简介</label>
              <textarea
                id="edit-desc"
                className="textarea-field"
                style={{ minHeight: '90px' }}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>

          {isTauriRuntime() && (
            <div>
              <button type="button" className="btn" onClick={handlePickCover}>
                <ImagePlus size={15} />
                从本地文件更换封面图片
              </button>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            id="btn-save-metadata"
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSubmit}
          >
            {saving ? '保存中...' : '保存修改'}
          </button>
        </div>
      </div>
    </div>
  );
}
