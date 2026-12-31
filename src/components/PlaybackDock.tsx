import {
  AudioLines,
  Captions,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { FavoriteButton } from './LibraryUI';
import { formatDuration, loopLabels } from '../utils/format';
import { trackLabel } from '../hooks/album';
import type { WorkDetail } from '../types';

export function SeekBar() {
  const { duration, currentTime, seek, abLoop } = useAudioPlayer();
  const [hover, setHover] = useState<number | null>(null);
  const pct = (t: number) =>
    duration > 0 ? Math.min(100, Math.max(0, (t / duration) * 100)) : 0;
  return (
    <div
      className="seek-bar"
      style={{ '--played': pct(currentTime) + '%' } as CSSProperties}
    >
      <input
        type="range"
        min={0}
        step={0.1}
        max={duration || 0}
        value={currentTime || 0}
        disabled={!duration}
        aria-label="播放进度"
        aria-valuetext={formatDuration(currentTime)}
        onChange={(e) => seek(e.target.valueAsNumber)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
        }}
        onMouseLeave={() => setHover(null)}
      />
      {abLoop.a != null && abLoop.b != null && (
        <i
          style={{
            left: pct(abLoop.a) + '%',
            width: pct(abLoop.b) - pct(abLoop.a) + '%',
          }}
        />
      )}
      {hover !== null && !!duration && (
        <output style={{ left: hover * 100 + '%' }}>
          {formatDuration(hover * duration)}
        </output>
      )}
    </div>
  );
}

export function PlaybackDock({
  onIdlePlay,
  onOpen,
}: {
  onIdlePlay: () => void;
  onOpen: (w: WorkDetail) => void;
}) {
  const p = useAudioPlayer();
  const w = p.work,
    t = p.currentTrack;
  const idle = !t || !w;
  const title = idle ? '续播最近音声' : p.isPlaying ? '暂停' : '播放';
  const loop = loopLabels[p.loopMode];
  const trackTitle = t ? trackLabel(t.name, p.currentIndex) : '尚未播放';
  const workInfo = w
    ? [w.cvs[0], w.title].filter(Boolean).join(' · ')
    : '点击播放，继续上次聆听';
  return (
    <footer
      className="playback-dock"
      aria-label="底部播放栏"
      inert={p.drawerOpen}
    >
      <div className="dock-info">
        <button
          className="dock-cover"
          disabled={idle}
          aria-label="打开沉浸播放器"
          onClick={() => p.openDrawer('lyrics')}
        >
          {w?.coverUrl ? (
            <img alt="" src={w.coverUrl} />
          ) : (
            <AudioLines size={22} />
          )}
        </button>
        <button
          className="dock-text"
          disabled={idle}
          title={idle ? undefined : [trackTitle, workInfo].join('\n')}
          onClick={() => w && onOpen(w)}
        >
          <strong>{trackTitle}</strong>
          <small>{workInfo}</small>
        </button>
        {w && <FavoriteButton work={w} />}
      </div>
      <div className="dock-middle">
        <div className="dock-transport">
          <button
            title="随机播放"
            aria-label="随机播放"
            aria-pressed={p.shuffle}
            onClick={p.toggleShuffle}
          >
            <Shuffle size={17} />
          </button>
          <button
            title="上一轨"
            aria-label="上一轨"
            disabled={idle}
            onClick={p.playPrev}
          >
            <SkipBack size={18} fill="currentColor" />
          </button>
          <button
            className="dock-main"
            title={title}
            aria-label={title}
            onClick={idle ? onIdlePlay : p.togglePlay}
          >
            {p.isPlaying ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" />
            )}
          </button>
          <button
            title="下一轨"
            aria-label="下一轨"
            disabled={idle}
            onClick={p.playNext}
          >
            <SkipForward size={18} fill="currentColor" />
          </button>
          <button
            title={loop}
            aria-label={loop}
            aria-pressed={p.loopMode !== 'sequential'}
            onClick={p.cycleLoopMode}
          >
            {p.loopMode === 'single' ? (
              <Repeat1 size={17} />
            ) : (
              <Repeat size={17} />
            )}
          </button>
        </div>
        <div className="dock-time">
          <time>{formatDuration(p.currentTime)}</time>
          <SeekBar />
          <time>{formatDuration(p.duration)}</time>
        </div>
      </div>
      <div className="dock-end">
        <button
          title={p.muted ? '取消静音' : '静音'}
          aria-label={p.muted ? '取消静音' : '静音'}
          onClick={p.toggleMute}
        >
          {p.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.01}
          aria-label="音量增益"
          value={p.muted ? 0 : p.volume}
          style={
            {
              '--played': (p.muted ? 0 : p.volume / 1.5) * 100 + '%',
            } as CSSProperties
          }
          onChange={(e) => {
            if (p.muted) p.toggleMute();
            p.setVolume(e.target.valueAsNumber);
          }}
        />
        <button
          title="同步字幕"
          aria-label="同步字幕"
          disabled={idle}
          onClick={() => p.openDrawer('lyrics')}
        >
          <Captions size={19} />
        </button>
        <button
          title="播放队列"
          aria-label="播放队列"
          disabled={idle}
          onClick={() => p.openDrawer('queue')}
        >
          <ListMusic size={19} />
        </button>
        <button
          title="沉浸播放"
          aria-label="沉浸播放"
          disabled={idle}
          onClick={() => p.openDrawer('none')}
        >
          <Maximize2 size={17} />
        </button>
        {!idle && (
          <button
            title="停止并关闭"
            aria-label="停止并关闭"
            onClick={p.closePlayer}
          >
            <X size={16} />
          </button>
        )}
      </div>
      {p.showFloatingLyric && p.activeCue?.text && (
        <button
          className="dock-lyric-ticker"
          onClick={() => p.openDrawer('lyrics')}
        >
          {p.activeCue.text}
        </button>
      )}
    </footer>
  );
}
