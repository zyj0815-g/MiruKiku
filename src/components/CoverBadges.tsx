import { Clock } from 'lucide-react';
import { formatDuration } from '../utils/format';

interface CoverBadgesProps {
  workCode?: string | null;
  ageRating?: string | null;
  isCloudOnly?: boolean;
  totalDurationSec?: number;
  isArchive?: boolean;
}

export function CoverBadges({
  workCode,
  ageRating,
  isCloudOnly = false,
  totalDurationSec = 0,
  isArchive = false,
}: CoverBadgesProps) {
  const showAge =
    ageRating === 'r18' || ageRating === 'r15' || ageRating === 'all';
  const showDuration = !isCloudOnly && !isArchive && totalDurationSec > 0;

  return (
    <>
      <div className="badge-col-tl">
        <span className="pill pill-code">{workCode || '本地归档'}</span>
        {showAge &&
          (ageRating === 'r18' ? (
            <span className="pill pill-r18">R-18</span>
          ) : ageRating === 'r15' ? (
            <span className="pill pill-r15">R-15</span>
          ) : (
            <span className="pill pill-all-ages">全年龄</span>
          ))}
      </div>

      <div className="badge-row-tr">
        {isCloudOnly ? (
          <span className="pill pill-cloud">云端</span>
        ) : (
          <span className="pill pill-local-badge">本地</span>
        )}
      </div>

      {showDuration && (
        <div className="badge-row-bl">
          <span className="pill pill-duration" title="音频总时长（已去重）">
            <Clock size={11} />
            {formatDuration(totalDurationSec)}
          </span>
        </div>
      )}
    </>
  );
}
