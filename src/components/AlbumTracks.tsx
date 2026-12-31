import { AudioLines, Captions, Ellipsis, Play } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '../utils/format';
import type { MediaEntry } from '../types';

import { trackLabel, type useAlbum } from '../hooks/album';

export function AlbumTracks({
  album,
  playingId,
  onPlay,
  onSubtitles,
  onMore,
  files,
}: {
  album: ReturnType<typeof useAlbum>;
  playingId: number | null;
  onPlay: (t: MediaEntry) => void;
  onSubtitles?: () => void;
  onMore?: (event: React.MouseEvent, track: MediaEntry) => void;
  files: MediaEntry[];
}) {
  const { tracks, current, versions, choose } = album;
  const subtitles = useMemo(
    () =>
      new Map(
        files.filter((f) => f.kind === 'subtitle').map((f) => [f.id, f.name]),
      ),
    [files],
  );
  if (!current) return null;
  const duration = tracks.reduce((s, t) => s + (t.durationSec || 0), 0);
  return (
    <section className="album-tracks">
      <header>
        <strong>{tracks.length} 首音轨</strong>
        <span>{duration > 0 && formatDuration(duration)}</span>
        <select
          aria-label="音频版本"
          className="select-control"
          value={current.key}
          onChange={(e) => choose(e.target.value)}
        >
          {versions.map((v) => (
            <option key={v.key} value={v.key}>
              {v.label}
            </option>
          ))}
        </select>
        {onSubtitles && (
          <button className="btn" onClick={onSubtitles}>
            <Captions size={16} />
            批量挂载字幕
          </button>
        )}
      </header>
      {tracks.map((t, i) => {
        const active = t.id === playingId;
        const sub =
          t.mountedSubtitleName ||
          (t.matchedSubtitleId != null && subtitles.get(t.matchedSubtitleId));
        return (
          <div
            key={t.virtualPath}
            className={'album-track' + (active ? ' is-playing' : '')}
            onContextMenu={(e) => onMore?.(e, t)}
          >
            <button
              type="button"
              className="track-main"
              onClick={() => onPlay(t)}
              title={t.virtualPath}
            >
              <span>
                {active ? (
                  <AudioLines size={17} />
                ) : (
                  String(i + 1).padStart(2, '0')
                )}
              </span>
              <Play size={15} fill="currentColor" />
              <strong>{trackLabel(t.name, i)}</strong>
              {sub && <small>{sub.split('.').pop()?.toUpperCase()}</small>}
              <time>{t.durationSec ? formatDuration(t.durationSec) : '—'}</time>
              {t.lastPosition > 0 && !!t.durationSec && (
                <progress value={t.lastPosition} max={t.durationSec} />
              )}
            </button>
            {onMore && (
              <button
                className="btn btn-ghost btn-icon"
                aria-label={'音轨操作 ' + t.name}
                onClick={(e) => onMore(e, t)}
              >
                <Ellipsis size={16} />
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
