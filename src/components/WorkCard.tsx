import { useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Ellipsis,
  Headphones,
  Play,
  Square,
  SquareCheck,
  Star,
} from 'lucide-react';
import type { WorkSummary } from '../types';
import { progressStatusLabel, workTypeLabel } from '../utils/format';
import { FavoriteButton } from './LibraryUI';
import { CoverBadges } from './CoverBadges';

interface WorkCardProps {
  work: WorkSummary;
  viewMode: 'grid' | 'list';
  selected?: boolean;
  onOpen: (work: WorkSummary) => void;
  onQuickAction: (work: WorkSummary) => void;
  onContextMenu?: (e: React.MouseEvent, work: WorkSummary) => void;
}

export function WorkCard({
  work,
  viewMode,
  onOpen,
  onQuickAction,
  onContextMenu,
  selected,
}: WorkCardProps) {
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const list = viewMode === 'list';
  const picking = selected !== undefined;
  const detail =
    work.workType === 'game' ||
    work.workType === 'mixed' ||
    (work.isCloudOnly && work.workType !== 'audio');
  const Icon = detail
    ? ArrowUpRight
    : work.workType === 'comic'
      ? BookOpen
      : Play;
  const action = detail
    ? '查看详情'
    : work.workType === 'comic'
      ? '打开阅读器'
      : '播放';
  const meta =
    [work.cvs.slice(0, 2).join('、'), work.circleName]
      .filter(Boolean)
      .join(' · ') || workTypeLabel(work.workType);
  const duration = work.lastTrackDurationSec ?? 0;
  const progress =
    work.progressStatus === 'completed'
      ? 100
      : work.lastPositionSec > 0 && duration > 0
        ? Math.min(100, (work.lastPositionSec / duration) * 100)
        : 0;
  const buttons = !picking && (
    <div className="artwork-actions">
      <button
        type="button"
        className="card-quick-action"
        title={action}
        aria-label={action + ' ' + work.title}
        onClick={(e) => {
          e.stopPropagation();
          if (detail) onOpen(work);
          else onQuickAction(work);
        }}
      >
        <Icon size={18} fill={Icon === Play ? 'currentColor' : 'none'} />
      </button>
      <FavoriteButton work={work} />
      {onContextMenu && (
        <button
          type="button"
          aria-label={'更多操作 ' + work.title}
          title="更多操作"
          onClick={(e) => {
            e.stopPropagation();
            onContextMenu(e, work);
          }}
        >
          <Ellipsis size={18} />
        </button>
      )}
    </div>
  );
  return (
    <article
      className={list ? 'media-line' : 'work-card'}
      data-work-id={work.id}
      data-work-code={work.workCode}
      data-selected={selected}
      onClick={() => onOpen(work)}
      onContextMenu={(e) => onContextMenu?.(e, work)}
    >
      <div className="work-cover-wrap">
        {work.coverUrl && work.coverUrl !== unavailable ? (
          <img
            src={work.coverUrl}
            onError={() => setUnavailable(work.coverUrl!)}
            alt=""
            loading="lazy"
            decoding="async"
            className="work-cover-img"
          />
        ) : (
          <div className="work-cover-placeholder">
            <Headphones size={25} />
            <span>{work.workCode || workTypeLabel(work.workType)}</span>
          </div>
        )}
        {!list && (
          <CoverBadges
            workCode={work.workCode}
            ageRating={work.ageRating}
            isCloudOnly={work.isCloudOnly}
            downloaded={work.isDownloaded}
            totalDurationSec={work.totalDurationSec}
            isArchive={work.isArchive}
          />
        )}
        {picking && (
          <span className="pick-mark">
            {selected ? <SquareCheck size={19} /> : <Square size={19} />}
          </span>
        )}
        {progress > 0 && (
          <progress
            className="cover-progress"
            aria-label={
              work.progressStatus === 'completed' ? '已完成' : '上次音轨进度'
            }
            value={progress}
            max={100}
          />
        )}
        {!list && buttons}
      </div>
      <div className="work-card-body">
        <h3 className="work-card-title" title={work.title}>
          <button
            type="button"
            className="card-detail-link"
            aria-pressed={selected}
            aria-label={(picking ? '选择 ' : '查看详情 ') + work.title}
          >
            {work.title}
          </button>
        </h3>
        <div className="work-card-meta" title={meta}>
          {meta}
        </div>
      </div>
      {list && (
        <>
          <span>{work.workCode}</span>
          <span>
            {work.isCloudOnly ? '云端' : work.isDownloaded ? '已下载' : '本地'}
          </span>
          <span>
            {work.userRating > 0 && (
              <>
                <Star size={13} /> {work.userRating}
              </>
            )}
          </span>
          <span>{progressStatusLabel(work.progressStatus)}</span>
          {buttons}
        </>
      )}
    </article>
  );
}
