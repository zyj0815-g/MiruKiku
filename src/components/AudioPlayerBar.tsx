import {
  ListMusic,
  MessageSquareQuote,
  Moon,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { formatDuration } from '../utils/format';

const SPEED_PRESETS = [0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
const SLEEP_PRESETS = [15, 30, 45, 60];

interface AudioPlayerBarProps {
  onIdlePlay: () => void;
}

export function AudioPlayerBar({ onIdlePlay }: AudioPlayerBarProps) {
  const player = useAudioPlayer();
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (player.drawerOpen) setMoreOpen(false);
  }, [player.drawerOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const hasTrack = Boolean(player.currentTrack && player.work);
  const progressPct =
    hasTrack && player.duration > 0
      ? Math.min(100, Math.max(0, (player.currentTime / player.duration) * 100))
      : 0;

  const abActive = player.abLoop.a !== null || player.abLoop.b !== null;
  const sleepActive = player.sleepTimer.mode !== 'off';

  return (
    <div
      className={`mini-capsule-host ${player.drawerOpen ? 'is-hidden' : ''}`}
      aria-hidden={player.drawerOpen}
      inert={player.drawerOpen}
    >
      {/* Live single-line floating synced lyric ticker when minimized */}
      {hasTrack && player.showFloatingLyric && player.activeCue?.text && (
        <button
          type="button"
          className="dock-lyric-ticker"
          title="点击展开全屏歌词"
          onClick={() => player.openDrawer('lyrics')}
        >
          {player.activeCue.text.replace(/\n/g, '  ·  ')}
        </button>
      )}

      <footer className="mini-capsule" aria-label="悬浮迷你播放器">
        {hasTrack && (
          <div className="mini-capsule-progress" aria-hidden="true">
            <div
              className="mini-capsule-progress-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        {/* Left: Transport controls matching Screenshot 2 */}
        <div className="mini-capsule-transport">
          <button type="button" className="mini-icon-btn sm" title="随机播放" aria-label="随机播放" aria-pressed={player.shuffle} onClick={player.toggleShuffle}>
            <Shuffle size={15} className={player.shuffle?'is-accent':''}/>
          </button>
          <button
            type="button"
            className="mini-icon-btn sm"
            title={`循环模式：${player.loopMode}`}
            aria-label={`循环模式：${player.loopMode}`}
            disabled={!hasTrack}
            onClick={player.cycleLoopMode}
          >
            {player.loopMode === 'single' ? (
              <Repeat1 size={15} className="is-accent" />

            ) : (
              <Repeat
                size={15}
                className={player.loopMode === 'list' ? 'is-accent' : ''}
              />
            )}
          </button>

          <button
            type="button"
            className="mini-icon-btn"
            title="上一轨"
            aria-label="上一轨"
            disabled={!hasTrack}
            onClick={player.playPrev}
          >
            <SkipBack size={16} fill="currentColor" />
          </button>

          <button
            id="btn-dock-play-pause"
            type="button"
            className="mini-play-btn"
            title={hasTrack ? (player.isPlaying ? '暂停' : '播放') : '续播最近音声'}
            aria-label={hasTrack ? (player.isPlaying ? '暂停' : '播放') : '续播最近音声'}
            onClick={() => {
              if (hasTrack) {
                player.togglePlay();
              } else {
                onIdlePlay();
              }
            }}
          >
            {hasTrack && player.isPlaying ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" style={{ marginLeft: '2px' }} />
            )}
          </button>

          <button
            type="button"
            className="mini-icon-btn"
            title="下一轨"
            aria-label="下一轨"
            disabled={!hasTrack}
            onClick={player.playNext}
          >
            <SkipForward size={16} fill="currentColor" />
          </button>
        </div>

        {/* Center: Track pill or "未在播放" idle state (Screenshot 2) */}
        <button
          type="button"
          className={`mini-capsule-now ${hasTrack ? 'interactive' : 'idle'}`}
          disabled={!hasTrack}
          title={hasTrack ? '展开全屏播放页与同步歌词' : '当前未在播放'}
          onClick={() => {
            if (hasTrack) player.openDrawer();
          }}
        >
          {hasTrack && player.work && player.currentTrack ? (
            <>
              {player.work.coverUrl ? (
                <img
                  src={player.work.coverUrl}
                  alt={player.work.title}
                  className="mini-capsule-cover"
                />
              ) : (
                <span className="mini-capsule-thumb-empty">
                  <Music size={14} />
                </span>
              )}
              <span className="mini-capsule-meta">
                <span className="mini-capsule-title">
                  {player.currentTrack.name}
                </span>
                <span className="mini-capsule-sub">
                  {player.work.cvs.length > 0
                    ? player.work.cvs.slice(0, 2).join(' / ')
                    : player.work.title}
                </span>
              </span>
            </>
          ) : (
            <>
              <span className="mini-capsule-thumb-empty">
                <Music size={14} />
              </span>
              <span className="mini-capsule-idle-label">未在播放</span>
            </>
          )}
        </button>

        {/* Right: Overflow ASMR menu + Lyrics bubble + Queue */}
        <div className="mini-capsule-actions">
          <div className="popover-wrap">
            <button
              id="btn-dock-more"
              type="button"
              className={`mini-icon-btn ${moreOpen || abActive || sleepActive || player.stereoPan !== 0 || player.playbackRate !== 1 ? 'has-badge' : ''}`}
              title="ASMR 快捷控制（A-B / 倍速 / 定时 / 声道）"
              aria-label="更多播放控制"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              <MoreHorizontal size={17} />
            </button>

            {moreOpen && (
              <div className="popover-menu above mini-more-popover">
                <div className="mini-popover-section">
                  <div className="mini-popover-label">
                    <Sliders size={12} />
                    音量与声道平衡
                  </div>
                  <div className="mini-popover-slider-row">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon sm"
                      aria-label={player.muted ? '取消静音' : '静音'}
                      onClick={player.toggleMute}
                    >
                      {player.muted || player.volume === 0 ? (
                        <VolumeX size={14} />
                      ) : (
                        <Volume2 size={14} />
                      )}
                    </button>
                    <input
                      type="range"
                      className="range-slider"
                      style={{ flex: 1 }}
                      min={0}
                      max={1.5}
                      step={0.02}
                      value={player.muted ? 0 : player.volume}
                      onChange={(e) => {
                        if (player.muted) player.toggleMute();
                        player.setVolume(Number(e.target.value));
                      }}
                    />
                    <span className="mini-popover-mono">
                      {Math.round(player.volume * 100)}%
                    </span>
                  </div>
                  <div className="mini-popover-slider-row">
                    <span className="mini-popover-sub">声道</span>
                    <input
                      type="range"
                      className="range-slider"
                      style={{ flex: 1 }}
                      min={-1}
                      max={1}
                      step={0.05}
                      value={player.stereoPan}
                      onChange={(e) => player.setStereoPan(Number(e.target.value))}
                    />
                    <span className="mini-popover-mono">
                      {player.stereoPan === 0
                        ? '居中'
                        : player.stereoPan < 0
                          ? `L${Math.round(Math.abs(player.stereoPan) * 100)}`
                          : `R${Math.round(player.stereoPan * 100)}`}
                    </span>
                  </div>
                </div>

                {hasTrack && (
                  <>
                    <div className="mini-popover-divider" />
                    <div className="mini-popover-section">
                      <div className="mini-popover-row">
                        <button
                          type="button"
                          className="dock-pill-btn"
                          onClick={() => player.skipBy(-10)}
                        >
                          <RotateCcw size={11} />
                          -10s
                        </button>
                        <button
                          type="button"
                          className="dock-pill-btn"
                          onClick={() => player.skipBy(10)}
                        >
                          <RotateCw size={11} />
                          +10s
                        </button>
                        <button
                          type="button"
                          className={`dock-pill-btn ${player.abLoop.a !== null ? 'amber' : ''}`}
                          onClick={player.setAbPointA}
                        >
                          A {player.abLoop.a !== null ? formatDuration(player.abLoop.a) : ''}
                        </button>
                        <button
                          type="button"
                          className={`dock-pill-btn ${player.abLoop.b !== null ? 'amber' : ''}`}
                          onClick={player.setAbPointB}
                        >
                          B {player.abLoop.b !== null ? formatDuration(player.abLoop.b) : ''}
                        </button>
                        {abActive && (
                          <button
                            type="button"
                            className="dock-pill-btn"
                            onClick={player.clearAbLoop}
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mini-popover-section">
                      <div className="mini-popover-label">播放倍速</div>
                      <div className="mini-popover-row">
                        {SPEED_PRESETS.map((spd) => (
                          <button
                            key={spd}
                            type="button"
                            className={`dock-pill-btn ${
                              player.playbackRate === spd ? 'active' : ''
                            }`}
                            onClick={() => player.setPlaybackRate(spd)}
                          >
                            {spd}x
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mini-popover-section">
                      <div className="mini-popover-label">
                        <Moon size={12} />
                        睡眠定时
                        {player.sleepTimer.mode === 'minutes'
                          ? ` · ${formatDuration(player.sleepTimer.remainingSec)}`
                          : player.sleepTimer.mode === 'end_of_track'
                            ? ' · 本轨后'
                            : ''}
                      </div>
                      <div className="mini-popover-row">
                        {SLEEP_PRESETS.map((m) => (
                          <button
                            key={m}
                            type="button"
                            className="dock-pill-btn"
                            onClick={() => player.setSleepMinutes(m)}
                          >
                            {m}m
                          </button>
                        ))}
                        <button
                          type="button"
                          className={`dock-pill-btn ${
                            player.sleepTimer.mode === 'end_of_track' ? 'amber' : ''
                          }`}
                          onClick={player.setSleepEndOfTrack}
                        >
                          本轨后
                        </button>
                        {sleepActive && (
                          <button
                            type="button"
                            className="dock-pill-btn"
                            onClick={player.clearSleepTimer}
                          >
                            取消
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mini-popover-divider" />
                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => {
                        player.closePlayer();
                        setMoreOpen(false);
                      }}
                    >
                      <span style={{ color: 'var(--danger)' }}>停止并关闭播放器</span>
                      <X size={13} color="var(--danger)" />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            id="btn-dock-lyrics"
            type="button"
            className={`mini-icon-btn ${player.subtitle ? 'has-sub' : ''}`}
            title="打开全屏歌词"
            aria-label="打开全屏歌词"
            disabled={!hasTrack}
            onClick={() => player.openDrawer('lyrics')}
          >
            <MessageSquareQuote size={16} />
          </button>

          <button
            id="btn-dock-queue"
            type="button"
            className="mini-icon-btn"
            title="打开播放队列"
            aria-label="打开播放队列"
            disabled={!hasTrack}
            onClick={() => player.openDrawer('queue')}
          >
            <ListMusic size={16} />
          </button>
        </div>
      </footer>
    </div>
  );
}
