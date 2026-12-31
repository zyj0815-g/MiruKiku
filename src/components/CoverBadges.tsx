import { ArrowDownToLine, Cloud } from 'lucide-react';
import { formatDuration } from '../utils/format';

interface CoverBadgesProps {
  workCode?: string | null;
  ageRating?: string | null;
  isCloudOnly?: boolean;
  totalDurationSec?: number;
  isArchive?: boolean;
  downloaded?: boolean;
}

export function CoverBadges({
  workCode,
  ageRating,
  isCloudOnly = false,
  totalDurationSec = 0,
  isArchive = false,
  downloaded = false,
}: CoverBadgesProps) {
  return (
    <>
      <div className="art-labels">
        {(ageRating === 'r18' || ageRating === 'r15') && (
          <span>{ageRating === 'r18' ? 'R-18' : 'R-15'}</span>
        )}
        {workCode && <span className="art-code">{workCode}</span>}
      </div>
      {(isCloudOnly || downloaded) && (
        <span className="art-source" title={isCloudOnly ? '云端' : '已下载'}>
          {isCloudOnly ? <Cloud size={15} /> : <ArrowDownToLine size={15} />}
        </span>
      )}
      {!isCloudOnly && !isArchive && totalDurationSec > 0 && (
        <span className="art-duration">{formatDuration(totalDurationSec)}</span>
      )}
    </>
  );
}
