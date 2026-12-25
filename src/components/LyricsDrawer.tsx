import {
  Archive,
  Captions,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileUp,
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
  SlidersHorizontal,
  Star,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { api, isTauriRuntime, pickSubtitlePath } from '../api/bridge';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { WorkDetail } from '../types';
import { formatDuration } from '../utils/format';
import { useContextMenu } from './ContextMenu';

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
const SLEEP_PRESETS = [15, 30, 45, 60, 90];

interface LyricsDrawerProps {
  onWorkUpdated?: (updated: WorkDetail) => void;
  onToast?: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type OpenPopover = null | 'more' | 'subtitles' | 'subOptions';

export function LyricsDrawer({ onWorkUpdated, onToast }: LyricsDrawerProps) {
  const player = useAudioPlayer();
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [asmrSubmenuOpen, setAsmrSubmenuOpen] = useState(false);
  const [showTotalDuration, setShowTotalDuration] = useState(false);
  const [favBusy, setFavBusy] = useState(false);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const { openMenu } = useContextMenu();

  const availableSubtitles = useMemo(() => {
    if (!player.work) return [];
    return player.work.files.filter((f) => !f.isDir && f.kind === 'subtitle');
  }, [player.work]);

  // Compute stable active cue index so depth-of-field blur never flickers between lines
  const activeCueIndex = useMemo(() => {
    const cues = player.subtitle?.cues;
    if (!cues || cues.length === 0) return -1;
    if (player.activeCue) {
      const exact = cues.findIndex((c) => c.index === player.activeCue!.index);
      if (exact >= 0) return exact;
    }
    const t = player.currentTime - player.subtitleOffsetSec;
    for (let i = cues.length - 1; i >= 0; i--) {
      if (t >= cues[i].startSec) return i;
    }
    return 0;
  }, [player.subtitle, player.activeCue, player.currentTime, player.subtitleOffsetSec]);

  useEffect(() => {
    if (!player.drawerOpen) {
      setOpenPopover(null);
      setAsmrSubmenuOpen(false);
    }
  }, [player.drawerOpen]);

  useEffect(() => {
    if (!player.drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (asmrSubmenuOpen) {
          setAsmrSubmenuOpen(false);
        } else if (openPopover) {
          setOpenPopover(null);
        } else {
          player.setDrawerOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player.drawerOpen, openPopover, asmrSubmenuOpen, player.setDrawerOpen]);

  useEffect(() => {
    if (
      player.drawerOpen &&
      player.drawerTab === 'lyrics' &&
      activeLineRef.current
    ) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeCueIndex, player.drawerOpen, player.drawerTab]);

  if (!player.drawerOpen || !player.work || !player.currentTrack) return null;

  const isFavorite = player.work.userRating >= 5;
  const progressPct =
    player.duration > 0
      ? Math.min(100, Math.max(0, (player.currentTime / player.duration) * 100))
      : 0;
  const remainingSec = Math.max(0, player.duration - player.currentTime);
  const abLeftPct =
    player.abLoop.a !== null && player.duration > 0
      ? (player.abLoop.a / player.duration) * 100
      : null;
  const abWidthPct =
    player.abLoop.a !== null &&
    player.abLoop.b !== null &&
    player.duration > 0
      ? ((player.abLoop.b - player.abLoop.a) / player.duration) * 100
      : null;

  const abActive = player.abLoop.a !== null || player.abLoop.b !== null;
  const sleepActive = player.sleepTimer.mode !== 'off';

  const togglePopover = (p: Exclude<OpenPopover, null>) => {
    setOpenPopover((cur) => {
      const next = cur === p ? null : p;
      if (next !== 'more') setAsmrSubmenuOpen(false);
      return next;
    });
  };

  const handleScrub = (e: MouseEvent<HTMLDivElement>) => {
    if (player.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    player.seek(ratio * player.duration);
  };

  const handleToggleFavorite = async () => {
    if (!player.work || favBusy) return;
    if (player.work.id <= 0) {
      onToast?.('请先将云端作品下载到本地媒体库后再设为喜爱', 'info');
      return;
    }
    setFavBusy(true);
    try {
      const nextRating = isFavorite ? 0 : 5;
      const updated = await api.updateWorkMetadata(player.work.id, {
        userRating: nextRating,
      });
      player.updateWork(updated);
      onWorkUpdated?.(updated);
      onToast?.(
        nextRating === 5 ? '已加入「喜爱作品」' : '已从「喜爱作品」移除',
        'success',
      );
    } catch (e) {
      onToast?.(String(e), 'error');
    } finally {
      setFavBusy(false);
    }
  };

  const handleImportExternalSub = async () => {
    const picked = await pickSubtitlePath();
    if (picked) {
      await player.loadExternalSubtitle(picked);
      setOpenPopover(null);
      onToast?.('已挂载外部字幕', 'success');
    }
  };

  const hasAnyStatusBadge =
    abActive ||
    player.playbackRate !== 1 ||
    sleepActive ||
    player.stereoPan !== 0 ||
    Boolean(player.currentTrack.audioFormat);

  const sideOpen = player.drawerTab !== 'none';

  return (
    <section
      className="np-sheet"
      aria-label="全屏沉浸播放与同步歌词"
      onClick={() => {
        if (openPopover || asmrSubmenuOpen) {
          setOpenPopover(null);
          setAsmrSubmenuOpen(false);
        }
      }}
    >
      {/* Vivid blurred artwork backdrop matching Screenshot 1 */}
      {player.work.coverUrl && (
        <div
          className="np-ambient-bg"
          style={{ backgroundImage: `url(${player.work.coverUrl})` }}
          aria-hidden="true"
        />
      )}
      <div className="np-ambient-scrim" aria-hidden="true" />

      {/* Top-left circular Liquid Glass Back button */}
      <button
        id="btn-close-lyrics-drawer"
        type="button"
        className="np-glass-circle np-back-btn"
        aria-label="返回"
        title="返回 (Esc)"
        onClick={(e) => {
          e.stopPropagation();
          player.setDrawerOpen(false);
        }}
      >
        <ChevronLeft size={20} />
      </button>

      {/* Top-right stacked circular Liquid Glass buttons (shown when Lyrics panel is open) */}
      {player.drawerTab === 'lyrics' && (
        <div
          className="np-right-top-actions"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="popover-wrap">
            <button
              id="btn-np-subtitles"
              type="button"
              className={`np-glass-circle ${
                player.subtitle ? 'is-tinted' : ''
              }`}
              title="选择或挂载外部字幕"
              aria-label="选择或挂载外部字幕"
              aria-expanded={openPopover === 'subtitles'}
              onClick={() => togglePopover('subtitles')}
            >
              <Captions size={18} />
            </button>

            {openPopover === 'subtitles' && (
              <div className="popover-menu np-popover below right wide">
                <div className="mini-popover-label">字幕轨道</div>
                <button
                  type="button"
                  className={`popover-option ${!player.subtitle ? 'active' : ''}`}
                  onClick={() => {
                    void player.selectSubtitleFile(null);
                    setOpenPopover(null);
                  }}
                >
                  <span>不显示字幕</span>
                </button>
                {availableSubtitles.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`popover-option ${
                      player.subtitle?.fileId === s.id ? 'active' : ''
                    }`}
                    onClick={() => {
                      void player.selectSubtitleFile(s.id);
                      setOpenPopover(null);
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.name}
                    </span>
                  </button>
                ))}

                {player.currentTrack.mountedSubtitleName && (
                  <>
                    <div className="mini-popover-divider" />
                    <div className="np-mounted-row">
                      <span
                        title={player.currentTrack.mountedSubtitlePath || ''}
                      >
                        已挂载：{player.currentTrack.mountedSubtitleName}
                      </span>
                      <button
                        type="button"
                        className="dock-pill-btn"
                        onClick={() => void player.unmountCurrentSubtitle()}
                      >
                        卸载
                      </button>
                    </div>
                  </>
                )}

                {isTauriRuntime() && (
                  <>
                    <div className="mini-popover-divider" />
                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => void handleImportExternalSub()}
                    >
                      <span>挂载外部 LRC / VTT / SRT 字幕</span>
                      <FileUp size={14} />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="popover-wrap">
            <button
              id="btn-np-sub-options"
              type="button"
              className={`np-glass-circle ${
                player.subtitleOffsetSec !== 0 ? 'is-active' : ''
              }`}
              title="字幕时间轴偏移与浮动字幕设置"
              aria-label="字幕时间轴偏移与浮动字幕设置"
              aria-expanded={openPopover === 'subOptions'}
              onClick={() => togglePopover('subOptions')}
            >
              <SlidersHorizontal size={17} />
            </button>

            {openPopover === 'subOptions' && (
              <div className="popover-menu np-popover below right wide">
                <div className="mini-popover-label">
                  时间轴偏移：{player.subtitleOffsetSec.toFixed(1)}s
                </div>
                <div className="mini-popover-row">
                  <button
                    type="button"
                    className="dock-pill-btn"
                    onClick={() =>
                      player.setSubtitleOffsetSec(
                        Number((player.subtitleOffsetSec - 0.5).toFixed(1)),
                      )
                    }
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    className="dock-pill-btn"
                    onClick={() => player.setSubtitleOffsetSec(0)}
                  >
                    重置 0s
                  </button>
                  <button
                    type="button"
                    className="dock-pill-btn"
                    onClick={() =>
                      player.setSubtitleOffsetSec(
                        Number((player.subtitleOffsetSec + 0.5).toFixed(1)),
                      )
                    }
                  >
                    +0.5s
                  </button>
                </div>
                <div className="mini-popover-divider" />
                <label className="np-checkbox-row">
                  <input
                    type="checkbox"
                    checked={player.showFloatingLyric}
                    onChange={(e) =>
                      player.setShowFloatingLyric(e.target.checked)
                    }
                  />
                  收起后在胶囊上方显示单行字幕
                </label>
                {player.subtitle?.encoding && (
                  <div className="mini-popover-sub">
                    当前格式：{player.subtitle.format.toUpperCase()} · 编码{' '}
                    {player.subtitle.encoding}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Stage (2-column when Lyrics/Queue open, centered when closed) */}
      <div className={`np-layout ${sideOpen ? '' : 'centered'}`}>
        {/* LEFT COLUMN: Cover, Metadata, Scrubber, Transport, Volume, Bottom-Left ASMR Controls */}
        <div className="np-left">
          <div
            className="np-cover-frame"
            role="button"
            tabIndex={0}
            aria-label={player.isPlaying ? '暂停播放' : '继续播放'}
            onClick={player.togglePlay}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                player.togglePlay();
              }
            }}
          >
            {player.work.coverUrl ? (
              <img
                src={player.work.coverUrl}
                alt={player.work.title}
                className="work-cover-img"
              />
            ) : (
              <div className="np-cover-placeholder">
                <Music size={48} />
                <span>{player.work.workCode || 'LOCAL AUDIO'}</span>
              </div>
            )}
          </div>

          {/* Title & CV + Favorite Star & More */}
          <div className="np-meta-row">
            <div className="np-meta-text">
              <h2 className="np-track-title" title={player.currentTrack.name}>
                {player.currentTrack.name}
              </h2>
              <div className="np-track-artist" title={player.work.title}>
                {player.work.cvs.length > 0
                  ? `${player.work.cvs.join(' / ')} · ${player.work.title}`
                  : player.work.title}
              </div>
            </div>

            <div className="np-meta-actions" onClick={(e) => e.stopPropagation()}>
              <button
                id="btn-np-favorite"
                type="button"
                className={`np-glass-circle sm ${isFavorite ? 'is-fav' : ''}`}
                title={isFavorite ? '从喜爱作品移除' : '加入喜爱作品'}
                aria-label={isFavorite ? '从喜爱作品移除' : '加入喜爱作品'}
                aria-pressed={isFavorite}
                disabled={favBusy}
                onClick={() => void handleToggleFavorite()}
              >
                <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
              </button>

              <div className="popover-wrap">
                <button
                  id="btn-np-more"
                  type="button"
                  className="np-glass-circle sm"
                  title="更多操作"
                  aria-label="更多操作"
                  aria-expanded={openPopover === 'more'}
                  onClick={() => togglePopover('more')}
                >
                  <MoreHorizontal size={16} />
                </button>

                {openPopover === 'more' && (
                  <div className="popover-menu np-popover above">
                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => player.skipBy(-10)}
                    >
                      <span>后退 10 秒</span>
                      <RotateCcw size={13} />
                    </button>
                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => player.skipBy(10)}
                    >
                      <span>快进 10 秒</span>
                      <RotateCw size={13} />
                    </button>
                    <div className="mini-popover-divider" />

                    {/* Cascading secondary submenu for ASMR sound effects & timer */}
                    <div
                      className="np-submenu-host"
                      onMouseEnter={() => setAsmrSubmenuOpen(true)}
                      onMouseLeave={() => setAsmrSubmenuOpen(false)}
                    >
                      <button
                        id="btn-np-asmr-submenu"
                        type="button"
                        className={`popover-option np-submenu-trigger ${
                          asmrSubmenuOpen ? 'active' : ''
                        }`}
                        aria-haspopup="menu"
                        aria-expanded={asmrSubmenuOpen}
                        onClick={() => setAsmrSubmenuOpen((v) => !v)}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                          <Sliders size={13} />
                          ASMR 声效与定时
                        </span>
                        <ChevronRight size={14} />
                      </button>

                      {asmrSubmenuOpen && (
                        <div className="np-submenu-panel" role="menu" aria-label="ASMR 声效与定时">
                          <div className="mini-popover-section">
                            <div className="mini-popover-label">左右声道平衡 (ASMR)</div>
                            <div className="mini-popover-slider-row">
                              <input
                                type="range"
                                className="range-slider"
                                style={{ flex: 1 }}
                                min={-1}
                                max={1}
                                step={0.05}
                                value={player.stereoPan}
                                onChange={(e) =>
                                  player.setStereoPan(Number(e.target.value))
                                }
                              />
                              <span className="mini-popover-mono">
                                {player.stereoPan === 0
                                  ? '居中'
                                  : player.stereoPan < 0
                                    ? `左 ${Math.round(Math.abs(player.stereoPan) * 100)}%`
                                    : `右 ${Math.round(player.stereoPan * 100)}%`}
                              </span>
                            </div>
                            {player.stereoPan !== 0 && (
                              <button
                                type="button"
                                className="dock-pill-btn"
                                style={{ alignSelf: 'flex-start' }}
                                onClick={() => player.setStereoPan(0)}
                              >
                                重置居中
                              </button>
                            )}
                          </div>

                          <div className="mini-popover-divider" />

                          <div className="mini-popover-section">
                            <div className="mini-popover-label">播放倍速与保调</div>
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
                            <label className="np-checkbox-row">
                              <input
                                type="checkbox"
                                checked={player.preservesPitch}
                                onChange={(e) =>
                                  player.setPreservesPitch(e.target.checked)
                                }
                              />
                              变速不变调（保留声线）
                            </label>
                          </div>

                          <div className="mini-popover-divider" />

                          <div className="mini-popover-section">
                            <div className="mini-popover-label">A-B 区间循环</div>
                            <div className="mini-popover-row">
                              <button
                                type="button"
                                className={`dock-pill-btn ${
                                  player.abLoop.a !== null ? 'amber' : ''
                                }`}
                                onClick={player.setAbPointA}
                              >
                                起点 A:{' '}
                                {player.abLoop.a !== null
                                  ? formatDuration(player.abLoop.a)
                                  : '--:--'}
                              </button>
                              <button
                                type="button"
                                className={`dock-pill-btn ${
                                  player.abLoop.b !== null ? 'amber' : ''
                                }`}
                                onClick={player.setAbPointB}
                              >
                                终点 B:{' '}
                                {player.abLoop.b !== null
                                  ? formatDuration(player.abLoop.b)
                                  : '--:--'}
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

                          <div className="mini-popover-divider" />

                          <div className="mini-popover-section">
                            <div className="mini-popover-label">
                              <Moon size={12} />
                              睡眠定时（结束前 5 秒柔和淡出）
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
                                  player.sleepTimer.mode === 'end_of_track'
                                    ? 'amber'
                                    : ''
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
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => {
                        setAsmrSubmenuOpen(false);
                        player.setDrawerTab('lyrics');
                        setOpenPopover('subtitles');
                      }}
                    >
                      <span>选择 / 挂载字幕</span>
                      <Captions size={13} />
                    </button>
                    <div className="mini-popover-divider" />
                    <button
                      type="button"
                      className="popover-option"
                      onClick={() => {
                        setAsmrSubmenuOpen(false);
                        setOpenPopover(null);
                        player.setDrawerOpen(false);
                      }}
                    >
                      <span>返回浏览</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Scrubber + Elapsed / Remaining (-4:19) */}
          <div className="np-scrubber-block">
            <div
              className="np-scrubber-hit"
              role="slider"
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(player.duration)}
              aria-valuenow={Math.round(player.currentTime)}
              tabIndex={0}
              onClick={handleScrub}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') player.skipBy(-5);
                if (e.key === 'ArrowRight') player.skipBy(5);
              }}
            >
              <div className="np-scrubber-rail">
                {abLeftPct !== null && abWidthPct !== null && (
                  <div
                    className="np-scrubber-ab"
                    style={{ left: `${abLeftPct}%`, width: `${abWidthPct}%` }}
                  />
                )}
                <div
                  className="np-scrubber-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
            <div className="np-time-row">
              <span>{formatDuration(player.currentTime)}</span>
              <button
                type="button"
                className="np-time-remaining-btn"
                title="点击切换剩余 / 总时长"
                onClick={() => setShowTotalDuration((v) => !v)}
              >
                {showTotalDuration
                  ? formatDuration(player.duration)
                  : `-${formatDuration(remainingSec)}`}
              </button>
            </div>
          </div>

          {/* Transport Row */}
          <div className="np-transport">
            <button
              type="button"
              className={`np-transport-btn sm ${
                player.loopMode === 'shuffle' ? 'is-active' : ''
              }`}
              title="随机 / 顺序切换"
              aria-label="随机播放"
              onClick={player.cycleLoopMode}
            >
              <Shuffle size={18} />
            </button>

            <button
              type="button"
              className="np-transport-btn"
              title="上一轨"
              aria-label="上一轨"
              onClick={player.playPrev}
            >
              <SkipBack size={28} fill="currentColor" />
            </button>

            <button
              id="btn-np-play-pause"
              type="button"
              className="np-transport-btn play"
              title={player.isPlaying ? '暂停' : '播放'}
              aria-label={player.isPlaying ? '暂停' : '播放'}
              onClick={player.togglePlay}
            >
              {player.isPlaying ? (
                <Pause size={38} fill="currentColor" />
              ) : (
                <Play size={38} fill="currentColor" style={{ marginLeft: '3px' }} />
              )}
            </button>

            <button
              type="button"
              className="np-transport-btn"
              title="下一轨"
              aria-label="下一轨"
              onClick={player.playNext}
            >
              <SkipForward size={28} fill="currentColor" />
            </button>

            <button
              type="button"
              className={`np-transport-btn sm ${
                player.loopMode === 'list' || player.loopMode === 'single'
                  ? 'is-active'
                  : ''
              }`}
              title={`循环模式：${player.loopMode}`}
              aria-label={`循环模式：${player.loopMode}`}
              onClick={player.cycleLoopMode}
            >
              {player.loopMode === 'single' ? (
                <Repeat1 size={18} />
              ) : (
                <Repeat size={18} />
              )}
            </button>
          </div>

          {/* Volume Slider */}
          <div className="np-volume-row">
            <button
              type="button"
              className="np-vol-btn"
              aria-label={player.muted ? '取消静音' : '静音'}
              onClick={player.toggleMute}
            >
              {player.muted || player.volume === 0 ? (
                <VolumeX size={15} />
              ) : (
                <Volume1 size={15} />
              )}
            </button>
            <input
              type="range"
              className="np-volume-slider"
              aria-label="音量增益"
              min={0}
              max={1.5}
              step={0.02}
              value={player.muted ? 0 : player.volume}
              onChange={(e) => {
                if (player.muted) player.toggleMute();
                player.setVolume(Number(e.target.value));
              }}
            />
            <Volume2 size={16} className="np-vol-high" aria-hidden="true" />
          </div>

          {/* Active micro status badges (click to open ASMR submenu inside •••) */}
          {hasAnyStatusBadge && (
            <div className="np-bottom-left" onClick={(e) => e.stopPropagation()}>
              <div
                className="np-status-chips"
                role="button"
                tabIndex={0}
                title="点击打开 ASMR 声效与定时设置"
                onClick={() => {
                  setOpenPopover('more');
                  setAsmrSubmenuOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setOpenPopover('more');
                    setAsmrSubmenuOpen(true);
                  }
                }}
              >
                {player.currentTrack.audioFormat && (
                  <span className="np-micro-chip">
                    {player.currentTrack.audioFormat}
                    {player.currentTrack.sampleRate
                      ? ` ${(player.currentTrack.sampleRate / 1000).toFixed(0)}k`
                      : ''}
                  </span>
                )}
                {player.currentTrack.archivePath && (
                  <span className="np-micro-chip">
                    <Archive size={10} />
                    直读
                  </span>
                )}
                {player.currentTrack.remoteWorkCode && (
                  <span className="np-micro-chip">Play 云端</span>
                )}
                {player.playbackRate !== 1 && (
                  <span className="np-micro-chip accent">
                    {player.playbackRate}x
                  </span>
                )}
                {abActive && <span className="np-micro-chip amber">A-B</span>}
                {sleepActive && (
                  <span className="np-micro-chip amber">
                    <Moon size={10} />
                    {player.sleepTimer.mode === 'minutes'
                      ? formatDuration(player.sleepTimer.remainingSec)
                      : '本轨后'}
                  </span>
                )}
                {player.stereoPan !== 0 && (
                  <span className="np-micro-chip accent">
                    {player.stereoPan < 0
                      ? `L${Math.round(Math.abs(player.stereoPan) * 100)}`
                      : `R${Math.round(player.stereoPan * 100)}`}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Depth-of-Field Lyrics / Queue (hidden when drawerTab === 'none') */}
        {sideOpen && (
          <div className="np-right">
            {player.drawerTab === 'lyrics' ? (
              <div className="np-lyrics-scroll">
                {!player.subtitle || player.subtitle.cues.length === 0 ? (
                  <div className="np-empty-lyrics">
                    <Captions size={38} />
                    <h3>当前音轨暂无同步字幕</h3>
                    <p>
                      MiruKiku 会自动匹配文件夹或压缩包内的同名 .lrc / .vtt / .srt 字幕（支持 UTF-8 与 Shift_JIS），也可以直接挂载外挂字幕。
                    </p>
                    {isTauriRuntime() && (
                      <button
                        type="button"
                        className="np-glass-pill-cta"
                        onClick={() => void handleImportExternalSub()}
                      >
                        <FileUp size={15} />
                        挂载外部 LRC / VTT / SRT 字幕
                      </button>
                    )}
                  </div>
                ) : (
                  player.subtitle.cues.map((cue, idx) => {
                    const isActive = idx === activeCueIndex;
                    const dist =
                      activeCueIndex >= 0
                        ? Math.min(3, Math.abs(idx - activeCueIndex))
                        : 0;
                    return (
                      <button
                        key={cue.index}
                        ref={isActive ? activeLineRef : undefined}
                        type="button"
                        data-dist={dist}
                        className={`np-lyric-line ${isActive ? 'active' : ''}`}
                        onClick={() =>
                          player.seek(cue.startSec + player.subtitleOffsetSec)
                        }
                      >
                        {cue.text}
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="np-queue-scroll">
                <div className="np-queue-heading">
                  <span>正在播放队列</span>
                  <span className="np-queue-count">{player.queue.length} 轨</span>
                </div>
                {player.queue.map((track, idx) => {
                  const active = idx === player.currentIndex;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      className={`np-queue-row ${active ? 'active' : ''}`}
                      onClick={() => player.selectQueueIndex(idx)}
                      onContextMenu={(e) =>
                        openMenu(e, [
                          {
                            id: 'play',
                            label: '播放此音轨',
                            icon: <Play size={13} />,
                            onSelect: () => player.selectQueueIndex(idx),
                          },
                          { type: 'separator', id: 'sep' },
                          {
                            id: 'copy',
                            label: '复制文件名',
                            icon: <Copy size={13} />,
                            onSelect: () => {
                              void navigator.clipboard?.writeText(track.name);
                              onToast?.('已复制文件名', 'success');
                            },
                          },
                        ])
                      }
                    >
                      <span className="np-queue-idx">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="np-queue-name">{track.name}</span>
                      {track.matchedSubtitleId && (
                        <span className="np-micro-chip">LRC</span>
                      )}
                      {track.durationSec ? (
                        <span className="np-queue-dur">
                          {formatDuration(track.durationSec)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-right horizontal circular glass toggle buttons (always pinned) */}
      <div
        className="np-right-bottom-actions"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          id="btn-np-tab-lyrics"
          type="button"
          className={`np-glass-circle ${
            player.drawerTab === 'lyrics' ? 'is-solid' : ''
          }`}
          title={player.drawerTab === 'lyrics' ? '关闭同步字幕' : '显示同步字幕'}
          aria-label={player.drawerTab === 'lyrics' ? '关闭同步字幕' : '显示同步字幕'}
          aria-pressed={player.drawerTab === 'lyrics'}
          onClick={() =>
            player.setDrawerTab(player.drawerTab === 'lyrics' ? 'none' : 'lyrics')
          }
        >
          <MessageSquareQuote size={18} />
        </button>
        <button
          id="btn-np-tab-queue"
          type="button"
          className={`np-glass-circle ${
            player.drawerTab === 'queue' ? 'is-solid' : ''
          }`}
          title={player.drawerTab === 'queue' ? '关闭播放队列' : '显示播放队列'}
          aria-label={player.drawerTab === 'queue' ? '关闭播放队列' : '显示播放队列'}
          aria-pressed={player.drawerTab === 'queue'}
          onClick={() =>
            player.setDrawerTab(player.drawerTab === 'queue' ? 'none' : 'queue')
          }
        >
          <ListMusic size={18} />
        </button>
      </div>
    </section>
  );
}
