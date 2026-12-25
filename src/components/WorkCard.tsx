import {
  Archive,
  BookOpen,
  Captions,
  Cloud,
  Gamepad2,
  Headphones,
  Play,
  Star,
} from 'lucide-react';
import type { WorkSummary } from '../types';
import {
  formatDuration,
  progressStatusLabel,
  workTypeLabel,
} from '../utils/format';
import { CoverBadges } from './CoverBadges';

interface WorkCardProps {
  work: WorkSummary;
  viewMode: 'grid' | 'list';
  onOpen: (work: WorkSummary) => void;
  onQuickAction: (work: WorkSummary) => void;
  onContextMenu?: (e: React.MouseEvent, work: WorkSummary) => void;
}

function TypeIcon({ type }: { type: WorkSummary['workType'] }) {
  if (type === 'comic') return <BookOpen size={12} />;
  if (type === 'game') return <Gamepad2 size={12} />;
  return <Headphones size={12} />;
}

export function WorkCard({
  work,
  viewMode,
  onOpen,
  onQuickAction,
  onContextMenu,
}: WorkCardProps) {
  const isCloud = Boolean(work.isCloudOnly);
  const showDuration =
    !isCloud && !work.isArchive && work.totalDurationSec > 0;
  const quickTitle = isCloud
    ? '打开云端文件'
    : work.workType === 'comic'
      ? '打开阅读器'
      : work.workType === 'game'
        ? '打开作品详情'
        : '立即播放';

  if (viewMode === 'list') {
    return (
      <article
        className="work-list-row"
        onClick={() => onOpen(work)}
        onContextMenu={(e) => onContextMenu?.(e, work)}
        data-work-id={work.id}
      >
        {work.coverUrl ? (
          <img
            src={work.coverUrl}
            alt={work.title}
            className="work-list-thumb"
            loading="lazy"
          />
        ) : (
          <div
            className="work-list-thumb"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-tertiary)',
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
            }}
          >
            {work.workCode || 'LOCAL'}
          </div>
        )}

        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span className="pill pill-code">{work.workCode || '本地归档'}</span>
            {work.ageRating === 'r18' && (
              <span className="pill pill-r18">R-18</span>
            )}
            {work.ageRating === 'r15' && (
              <span className="pill pill-r15">R-15</span>
            )}
            {work.ageRating === 'all' && (
              <span className="pill pill-all-ages">全年龄</span>
            )}
            {isCloud ? (
              <span className="pill pill-cloud">云端</span>
            ) : (
              <span className="pill pill-local-badge">本地</span>
            )}
            {showDuration && (
              <span className="mini-tag" style={{ fontFamily: 'var(--font-mono)' }}>
                {formatDuration(work.totalDurationSec)}
              </span>
            )}
            {work.isArchive && (
              <span className="mini-tag">
                <Archive size={10} style={{ marginRight: '3px', verticalAlign: '-1px' }} />
                {(work.archiveFormat || 'ZIP').toUpperCase()}
              </span>
            )}
            {work.hasSubtitles && (
              <span className="mini-tag">
                <Captions size={10} style={{ marginRight: '3px', verticalAlign: '-1px' }} />
                LRC
              </span>
            )}
          </div>
          <h3 className="work-card-title" style={{ WebkitLineClamp: 1 }}>
            {work.title}
          </h3>
          <div className="work-card-meta">
            <span>{work.circleName || workTypeLabel(work.workType)}</span>
            {work.cvs.length > 0 && <span>· CV: {work.cvs.join(' / ')}</span>}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          {!isCloud && (
            <span className={`status-dot ${work.progressStatus}`}>
              {progressStatusLabel(work.progressStatus)}
            </span>
          )}
          {work.userRating > 0 && (
            <span className="rating-inline">
              <Star size={12} fill="currentColor" />
              {work.userRating}
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={(e) => {
              e.stopPropagation();
              onQuickAction(work);
            }}
          >
            {isCloud ? (
              <>
                <Cloud size={13} />
                云端
              </>
            ) : (
              <>
                <Play size={13} fill="currentColor" />
                {work.workType === 'comic'
                  ? '阅读'
                  : work.workType === 'game'
                    ? '详情'
                    : '播放'}
              </>
            )}
          </button>
        </div>
      </article>
    );
  }

  return (
    <article
      className="work-card"
      onClick={() => onOpen(work)}
      onContextMenu={(e) => onContextMenu?.(e, work)}
      data-work-id={work.id}
    >
      <div className="work-cover-wrap">
        {work.coverUrl ? (
          <img
            src={work.coverUrl}
            alt={work.title}
            className="work-cover-img"
            loading="lazy"
          />
        ) : (
          <div className="work-cover-placeholder">
            <TypeIcon type={work.workType} />
            <div className="work-cover-placeholder-code">
              {work.workCode || 'LOCAL ARCHIVE'}
            </div>
            <div style={{ fontSize: '12px', lineHeight: 1.4 }}>
              {work.title.slice(0, 28)}
            </div>
          </div>
        )}

        <CoverBadges
          workCode={work.workCode}
          ageRating={work.ageRating}
          isCloudOnly={isCloud}
          totalDurationSec={work.totalDurationSec}
          isArchive={work.isArchive}
        />

        <button
          type="button"
          className="card-quick-action"
          title={quickTitle}
          onClick={(e) => {
            e.stopPropagation();
            onQuickAction(work);
          }}
        >
          {isCloud ? (
            <Play size={17} fill="currentColor" />
          ) : work.workType === 'comic' ? (
            <BookOpen size={17} />
          ) : work.workType === 'game' ? (
            <Gamepad2 size={17} />
          ) : (
            <Play size={17} fill="currentColor" />
          )}
        </button>
      </div>

      <div className="work-card-body">
        <h3 className="work-card-title" title={work.title}>
          {work.title}
        </h3>
        <div className="work-card-meta">
          <span>{work.circleName || (isCloud ? 'DLsite 云端' : '本地归档')}</span>
          {work.releaseDate && <span>· {work.releaseDate}</span>}
        </div>
        {(work.cvs.length > 0 ||
          work.tags.length > 0 ||
          work.hasSubtitles ||
          work.isArchive) && (
          <div className="work-card-cvs">
            {work.hasSubtitles && (
              <span className="mini-tag" title="含同步字幕">
                LRC
              </span>
            )}
            {work.isArchive && (
              <span className="mini-tag" title="免解压压缩包直读">
                {(work.archiveFormat || 'ZIP').toUpperCase()}
              </span>
            )}
            {work.cvs.slice(0, 2).map((cv) => (
              <span key={cv} className="mini-tag cv">
                {cv}
              </span>
            ))}
            {work.tags.slice(0, 2).map((t) => (
              <span key={t} className="mini-tag">
                {t}
              </span>
            ))}
          </div>
        )}
        <div className="work-card-footer">
          {isCloud ? (
            <span className="status-dot unplayed">DLsite 云端已购</span>
          ) : (
            <span className={`status-dot ${work.progressStatus}`}>
              {progressStatusLabel(work.progressStatus)}
            </span>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {work.userRating > 0 ? (
              <span className="rating-inline" title="我的评分">
                <Star size={12} fill="currentColor" />
                {work.userRating}.0
              </span>
            ) : work.dlsiteRating ? (
              <span
                className="rating-inline"
                style={{ opacity: 0.72 }}
                title="DLsite 评分"
              >
                <Star size={11} />
                {work.dlsiteRating.toFixed(2)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
