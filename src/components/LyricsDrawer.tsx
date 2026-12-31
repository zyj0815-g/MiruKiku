import { useDialogFocus } from '../hooks/useDialogFocus';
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
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FavoriteButton } from './LibraryUI';
import { useAppearance } from '../hooks/library';
import { SeekBar } from './PlaybackDock';
import { trackLabel } from '../hooks/album';
import { isTauriRuntime, pickSubtitlePath } from '../api/bridge';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { MediaEntry, WorkDetail } from '../types';
import { formatDuration, loopLabels } from '../utils/format';
import { useContextMenu } from './ContextMenu';

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
const SLEEP_PRESETS = [15, 30, 45, 60, 90];
const SHEET_EXIT_MS = 480;
const SIDE_EXIT_MS = 400;
const TOP_ACTIONS_EXIT_MS = 280;
const FLIP_DURATION_MS = 500;
const FLIP_FALLBACK_MS = 540;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface LyricsDrawerProps {
  onOpen: (w: WorkDetail) => void;
  onCast: (name: string) => void;
  onToast?: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type OpenPopover = null | 'more' | 'subtitles' | 'subOptions';

export function LyricsDrawer({ onOpen, onCast, onToast }: LyricsDrawerProps) {
  const player = useAudioPlayer();
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [asmrSubmenuOpen, setAsmrSubmenuOpen] = useState(false);
  const [showTotalDuration, setShowTotalDuration] = useState(false);
  const { options, change } = useAppearance();
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useDialogFocus<HTMLElement>({
    open: player.drawerOpen && !!player.currentTrack,
    onEscape: () => {
      if (asmrSubmenuOpen) setAsmrSubmenuOpen(false);
      else if (openPopover) setOpenPopover(null);
      else player.setDrawerOpen(false);
    },
  });
  const leftColRef = useRef<HTMLDivElement | null>(null);
  const coverFrameRef = useRef<HTMLDivElement | null>(null);
  const prevLeftRectRef = useRef<DOMRect | null>(null);
  const prevCoverRectRef = useRef<DOMRect | null>(null);
  const prevSideOpenRef = useRef<boolean>(player.drawerTab !== 'none');
  const prevVisibleRef = useRef<boolean>(false);
  const flipActiveRef = useRef<boolean>(false);
  const flipTimerRef = useRef<number | null>(null);
  const flipEndListenerRef = useRef<((e: TransitionEvent) => void) | null>(
    null,
  );
  const closeTimerRef = useRef<number | null>(null);
  const sideTimerRef = useRef<number | null>(null);
  const topActionsTimerRef = useRef<number | null>(null);
  const { openMenu } = useContextMenu();

  const shouldBeOpen = Boolean(
    player.drawerOpen && player.work && player.currentTrack,
  );
  const [mounted, setMounted] = useState(shouldBeOpen);
  const [lastWork, setLastWork] = useState<WorkDetail | null>(player.work);
  const [lastTrack, setLastTrack] = useState<MediaEntry | null>(
    player.currentTrack,
  );

  const sideOpen = player.drawerTab !== 'none';
  const [sideMounted, setSideMounted] = useState(sideOpen);
  const [lastSideTab, setLastSideTab] = useState<'lyrics' | 'queue'>(
    player.drawerTab === 'queue' ? 'queue' : 'lyrics',
  );

  const lyricsTopOpen = player.drawerTab === 'lyrics';
  const [topActionsMounted, setTopActionsMounted] = useState(lyricsTopOpen);

  const captureRects = useCallback(() => {
    if (leftColRef.current) {
      prevLeftRectRef.current = leftColRef.current.getBoundingClientRect();
    }
    if (coverFrameRef.current) {
      prevCoverRectRef.current = coverFrameRef.current.getBoundingClientRect();
    }
  }, []);

  const clearFlipStyles = useCallback(() => {
    if (flipTimerRef.current !== null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (leftColRef.current && flipEndListenerRef.current) {
      leftColRef.current.removeEventListener(
        'transitionend',
        flipEndListenerRef.current,
      );
      flipEndListenerRef.current = null;
    }
    if (leftColRef.current) {
      leftColRef.current.style.transition = '';
      leftColRef.current.style.transform = '';
      leftColRef.current.style.willChange = '';
    }
    if (coverFrameRef.current) {
      coverFrameRef.current.style.transition = '';
      coverFrameRef.current.style.transform = '';
      coverFrameRef.current.style.transformOrigin = '';
      coverFrameRef.current.style.willChange = '';
    }
    flipActiveRef.current = false;
  }, []);

  // Cache last valid work/track so graceful exit never blanks out
  useEffect(() => {
    if (player.work) setLastWork(player.work);
    if (player.currentTrack) setLastTrack(player.currentTrack);
  }, [player.work, player.currentTrack]);

  // Controlled mount/exit lifecycle for full-screen Now Playing sheet
  useEffect(() => {
    if (shouldBeOpen) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setMounted(true);
      return;
    }

    if (!mounted) return;
    setOpenPopover(null);
    setAsmrSubmenuOpen(false);

    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }

    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setMounted(false);
    }, SHEET_EXIT_MS);
  }, [shouldBeOpen, mounted]);

  // Controlled mount/exit lifecycle for right panel (lyrics / queue)
  useEffect(() => {
    if (player.drawerTab === 'lyrics' || player.drawerTab === 'queue') {
      setLastSideTab(player.drawerTab);
      if (sideTimerRef.current !== null) {
        window.clearTimeout(sideTimerRef.current);
        sideTimerRef.current = null;
      }
      setSideMounted(true);
      return;
    }

    if (!sideMounted) return;
    if (prefersReducedMotion()) {
      setSideMounted(false);
      return;
    }

    if (sideTimerRef.current !== null) {
      window.clearTimeout(sideTimerRef.current);
    }
    sideTimerRef.current = window.setTimeout(() => {
      sideTimerRef.current = null;
      setSideMounted(false);
    }, SIDE_EXIT_MS);
  }, [player.drawerTab, sideMounted]);

  // Controlled mount/exit lifecycle for top-right lyric action buttons
  useEffect(() => {
    if (lyricsTopOpen) {
      if (topActionsTimerRef.current !== null) {
        window.clearTimeout(topActionsTimerRef.current);
        topActionsTimerRef.current = null;
      }
      setTopActionsMounted(true);
      return;
    }

    if (!topActionsMounted) return;
    if (prefersReducedMotion()) {
      setTopActionsMounted(false);
      return;
    }

    if (topActionsTimerRef.current !== null) {
      window.clearTimeout(topActionsTimerRef.current);
    }
    topActionsTimerRef.current = window.setTimeout(() => {
      topActionsTimerRef.current = null;
      setTopActionsMounted(false);
    }, TOP_ACTIONS_EXIT_MS);
  }, [lyricsTopOpen, topActionsMounted]);

  // Cleanup all timers & FLIP listeners on unmount
  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      if (sideTimerRef.current !== null) {
        window.clearTimeout(sideTimerRef.current);
      }
      if (topActionsTimerRef.current !== null) {
        window.clearTimeout(topActionsTimerRef.current);
      }
      clearFlipStyles();
    };
  }, [clearFlipStyles]);

  const reducedMotion = prefersReducedMotion();
  const activeWork = player.work ?? lastWork;
  const activeTrack = player.currentTrack ?? lastTrack;
  const isVisible =
    (shouldBeOpen || (mounted && !reducedMotion)) &&
    Boolean(activeWork && activeTrack);
  const isClosing = !shouldBeOpen && mounted && !reducedMotion;
  const abActive = player.abLoop.a !== null || player.abLoop.b !== null;
  const sleepActive = player.sleepTimer.mode !== 'off';
  const hasAnyStatusBadge =
    abActive ||
    sleepActive ||
    player.playbackRate !== 1 ||
    player.stereoPan !== 0 ||
    Boolean(activeTrack?.archivePath || activeTrack?.remoteWorkCode);

  // Keep cached rects accurate on resize (and avoid stale transforms mid-flight)
  useEffect(() => {
    if (!isVisible) return;
    const onResize = () => {
      if (!flipActiveRef.current) captureRects();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isVisible, captureRects]);

  // Keep cached rects fresh when track or status badge row height changes
  useEffect(() => {
    if (isVisible && !isClosing && !flipActiveRef.current) {
      captureRects();
    }
  }, [activeTrack?.id, hasAnyStatusBadge, isVisible, isClosing, captureRects]);

  // Pure-GPU FLIP animation when toggling right panel (centering cover & controls)
  useLayoutEffect(() => {
    if (!isVisible || isClosing) {
      clearFlipStyles();
      prevVisibleRef.current = false;
      prevSideOpenRef.current = sideOpen;
      if (!isVisible) {
        prevLeftRectRef.current = null;
        prevCoverRectRef.current = null;
      }
      return;
    }

    const leftEl = leftColRef.current;
    const coverEl = coverFrameRef.current;
    if (!leftEl || !coverEl) return;

    const wasVisible = prevVisibleRef.current;
    const prevSideOpen = prevSideOpenRef.current;
    prevVisibleRef.current = true;
    prevSideOpenRef.current = sideOpen;

    if (!wasVisible || prevSideOpen === sideOpen) {
      captureRects();
      return;
    }

    // If flipping mid-flight, snapshot current visual rects before clearing styles
    const fromLeft = flipActiveRef.current
      ? leftEl.getBoundingClientRect()
      : prevLeftRectRef.current;
    const fromCover = flipActiveRef.current
      ? coverEl.getBoundingClientRect()
      : prevCoverRectRef.current;

    clearFlipStyles();

    const toLeft = leftEl.getBoundingClientRect();
    const toCover = coverEl.getBoundingClientRect();
    prevLeftRectRef.current = toLeft;
    prevCoverRectRef.current = toCover;

    if (prefersReducedMotion() || !fromLeft || !fromCover) {
      return;
    }

    // Translate-only for .np-left so typography stays razor-sharp
    const leftDx =
      fromLeft.left + fromLeft.width / 2 - (toLeft.left + toLeft.width / 2);
    const leftDy =
      fromLeft.top + fromLeft.height / 2 - (toLeft.top + toLeft.height / 2);

    // Relative transform for .np-cover-frame so it glides & scales without double-translating
    const coverRelDx =
      fromCover.left +
      fromCover.width / 2 -
      (toCover.left + toCover.width / 2 + leftDx);
    const coverRelDy =
      fromCover.top +
      fromCover.height / 2 -
      (toCover.top + toCover.height / 2 + leftDy);
    const scaleX = toCover.width > 0 ? fromCover.width / toCover.width : 1;
    const scaleY = toCover.height > 0 ? fromCover.height / toCover.height : 1;

    const noDelta =
      Math.abs(leftDx) < 0.5 &&
      Math.abs(leftDy) < 0.5 &&
      Math.abs(coverRelDx) < 0.5 &&
      Math.abs(coverRelDy) < 0.5 &&
      Math.abs(scaleX - 1) < 0.005 &&
      Math.abs(scaleY - 1) < 0.005;
    if (noDelta) return;

    flipActiveRef.current = true;
    leftEl.style.transition = 'none';
    leftEl.style.willChange = 'transform';
    leftEl.style.transform = `translate3d(${leftDx}px, ${leftDy}px, 0)`;

    coverEl.style.transition = 'none';
    coverEl.style.transformOrigin = 'center center';
    coverEl.style.willChange = 'transform';
    coverEl.style.transform = `translate3d(${coverRelDx}px, ${coverRelDy}px, 0) scale(${scaleX}, ${scaleY})`;

    // Force reflow so inverse transforms commit before animating to identity
    void leftEl.offsetWidth;

    leftEl.style.transition = `transform ${FLIP_DURATION_MS}ms var(--ease-sheet)`;
    leftEl.style.transform = 'translate3d(0, 0, 0)';

    coverEl.style.transition = `transform ${FLIP_DURATION_MS}ms var(--ease-sheet)`;
    coverEl.style.transform = 'translate3d(0, 0, 0) scale(1)';

    const finish = () => {
      clearFlipStyles();
      captureRects();
    };

    const onEnd = (e: TransitionEvent) => {
      if (e.target === leftEl && e.propertyName === 'transform') {
        finish();
      }
    };
    flipEndListenerRef.current = onEnd;
    leftEl.addEventListener('transitionend', onEnd);
    flipTimerRef.current = window.setTimeout(finish, FLIP_FALLBACK_MS);
  }, [sideOpen, isVisible, isClosing, clearFlipStyles, captureRects]);

  const availableSubtitles = useMemo(() => {
    if (!activeWork) return [];
    return activeWork.files.filter((f) => !f.isDir && f.kind === 'subtitle');
  }, [activeWork]);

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
  }, [
    player.subtitle,
    player.activeCue,
    player.currentTime,
    player.subtitleOffsetSec,
  ]);

  useEffect(() => {
    if (!player.drawerOpen) {
      setOpenPopover(null);
      setAsmrSubmenuOpen(false);
    }
  }, [player.drawerOpen]);

  useEffect(() => {
    if (
      player.drawerOpen &&
      player.drawerTab === 'lyrics' &&
      activeLineRef.current
    ) {
      const line = activeLineRef.current;
      const pane = line.parentElement;
      if (!pane) return;
      // Only the lyrics pane scrolls. An ancestor can also scroll with scrollIntoView.
      const row = line.getBoundingClientRect();
      const bounds = pane.getBoundingClientRect();
      pane.scrollTo({
        top:
          pane.scrollTop +
          row.top -
          bounds.top +
          (row.height - bounds.height) / 2,
        behavior: reducedMotion ? 'instant' : 'smooth',
      });
    }
  }, [
    activeCueIndex,
    player.drawerOpen,
    player.drawerTab,
    options.size,
    options.spacing,
    reducedMotion,
  ]);

  if (!isVisible || !activeWork || !activeTrack) return null;

  const remainingSec = Math.max(0, player.duration - player.currentTime);

  const { audioFormat, sampleRate, bitrateKbps } = activeTrack;
  const quality = [
    audioFormat?.trim(),
    sampleRate && sampleRate > 0 ? `${sampleRate / 1000} kHz` : null,
    bitrateKbps && bitrateKbps > 0 ? `${bitrateKbps} kbps` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const openAudioSettings = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setOpenPopover('more');
    setAsmrSubmenuOpen(true);
  };

  const togglePopover = (p: Exclude<OpenPopover, null>) => {
    setOpenPopover((cur) => {
      const next = cur === p ? null : p;
      if (next !== 'more') setAsmrSubmenuOpen(false);
      return next;
    });
  };

  const handleImportExternalSub = async () => {
    const picked = await pickSubtitlePath();
    if (picked) {
      await player.loadExternalSubtitle(picked);
      setOpenPopover(null);
      onToast?.('已挂载外部字幕', 'success');
    }
  };

  const renderSidePanel = sideOpen || (sideMounted && !reducedMotion);
  const isSideExiting = !sideOpen && sideMounted && !reducedMotion;
  const activeSideTab =
    sideOpen && player.drawerTab !== 'none' ? player.drawerTab : lastSideTab;
  const renderTopActions =
    lyricsTopOpen || (topActionsMounted && !reducedMotion);
  const isTopActionsExiting =
    !lyricsTopOpen && topActionsMounted && !reducedMotion;

  return (
    <section
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      className={`np-sheet ${isClosing ? 'is-closing' : ''}`}
      aria-label="全屏沉浸播放与同步歌词"
      aria-hidden={isClosing}
      onAnimationEnd={(e) => {
        if (
          e.target === sheetRef.current &&
          !isClosing &&
          !flipActiveRef.current
        ) {
          captureRects();
        }
      }}
      onClick={() => {
        if (openPopover || asmrSubmenuOpen) {
          setOpenPopover(null);
          setAsmrSubmenuOpen(false);
        }
      }}
    >
      {/* Vivid blurred artwork backdrop matching Screenshot 1 */}
      {activeWork.coverUrl && (
        <div
          className="np-ambient-bg"
          style={{ backgroundImage: `url(${activeWork.coverUrl})` }}
          aria-hidden="true"
        />
      )}
      <div className="np-ambient-scrim" aria-hidden="true" />

      {/* Drag region between back button and window controls */}
      <div
        className="np-drag-region"
        data-tauri-drag-region
        aria-hidden="true"
      />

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
      {renderTopActions && (
        <div
          className={`np-right-top-actions ${
            isTopActionsExiting ? 'is-exiting' : ''
          }`}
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

                {activeTrack.mountedSubtitleName && (
                  <>
                    <div className="mini-popover-divider" />
                    <div className="np-mounted-row">
                      <span title={activeTrack.mountedSubtitlePath || ''}>
                        已挂载：{activeTrack.mountedSubtitleName}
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
              title="字幕显示、时间轴与浮动字幕设置"
              aria-label="字幕显示、时间轴与浮动字幕设置"
              aria-expanded={openPopover === 'subOptions'}
              onClick={() => togglePopover('subOptions')}
            >
              <SlidersHorizontal size={17} />
            </button>

            {openPopover === 'subOptions' && (
              <div className="popover-menu np-popover below right wide">
                <div className="caption-options">
                  <label>
                    字号
                    <input
                      type="range"
                      aria-label="字幕字号"
                      min={24}
                      max={36}
                      step={1}
                      value={options.size}
                      onChange={(e) => change({ size: e.target.valueAsNumber })}
                    />
                    {options.size}
                  </label>
                  <label>
                    行距
                    <select
                      value={options.spacing}
                      onChange={(e) => change({ spacing: e.target.value })}
                    >
                      <option value="tight">紧凑</option>
                      <option value="normal">标准</option>
                      <option value="loose">宽松</option>
                    </select>
                  </label>
                  <label>
                    对齐
                    <select
                      value={options.align}
                      onChange={(e) => change({ align: e.target.value })}
                    >
                      <option value="left">左对齐</option>
                      <option value="center">居中</option>
                    </select>
                  </label>
                </div>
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
                  收起后在播放栏上方显示单行字幕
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
        <div ref={leftColRef} className="np-left">
          <div
            ref={coverFrameRef}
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
            {activeWork.coverUrl ? (
              <img
                src={activeWork.coverUrl}
                alt={activeWork.title}
                className="work-cover-img"
              />
            ) : (
              <div className="np-cover-placeholder">
                <Music size={48} />
                <span>{activeWork.workCode || 'LOCAL AUDIO'}</span>
              </div>
            )}
          </div>

          {/* Title & CV + Favorite Star & More */}
          <div className="np-meta-row">
            <div className="np-meta-text">
              <h2 className="np-track-title" title={activeTrack.name}>
                {trackLabel(activeTrack.name, player.currentIndex)}
              </h2>
              <div className="np-track-artist" title={activeWork.title}>
                {activeWork.cvs.length > 0 && (
                  <span className="np-track-cast">
                    {activeWork.cvs.map((cv) => (
                      <button
                        key={cv}
                        title={cv}
                        onClick={() => {
                          player.setDrawerOpen(false);
                          onCast(cv);
                        }}
                      >
                        {cv}
                      </button>
                    ))}
                  </span>
                )}
                <button
                  onClick={() => {
                    player.setDrawerOpen(false);
                    onOpen(activeWork);
                  }}
                >
                  {activeWork.title}
                </button>
              </div>
            </div>

            <div
              className="np-meta-actions"
              onClick={(e) => e.stopPropagation()}
            >
              <FavoriteButton
                work={activeWork}
                className="np-glass-circle sm"
              />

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
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '7px',
                          }}
                        >
                          <Sliders size={13} />
                          ASMR 声效与定时
                        </span>
                        <ChevronRight size={14} />
                      </button>

                      {asmrSubmenuOpen && (
                        <div
                          className="np-submenu-panel"
                          role="menu"
                          aria-label="ASMR 声效与定时"
                        >
                          <div className="mini-popover-section">
                            <div className="mini-popover-label">
                              左右声道平衡 (ASMR)
                            </div>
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
                            <div className="mini-popover-label">
                              播放倍速与保调
                            </div>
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
                            <div className="mini-popover-label">
                              A-B 区间循环
                            </div>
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
            <SeekBar />
            <div className="np-time-row">
              <span>{formatDuration(player.currentTime)}</span>
              {quality && (
                <button
                  type="button"
                  className="np-audio-quality"
                  title={quality}
                  aria-label={`${quality}，打开声效与定时设置`}
                  onClick={openAudioSettings}
                >
                  {quality}
                </button>
              )}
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
                player.shuffle ? 'is-active' : ''
              }`}
              title="随机 / 顺序切换"
              aria-label="随机播放"
              aria-pressed={player.shuffle}
              onClick={player.toggleShuffle}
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
                <Play
                  size={38}
                  fill="currentColor"
                  style={{ marginLeft: '3px' }}
                />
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
              title={`循环模式：${loopLabels[player.loopMode]}`}
              aria-label={`循环模式：${loopLabels[player.loopMode]}`}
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

          <div className="np-shortcuts" onClick={(e) => e.stopPropagation()}>
            <label>
              {player.playbackRate}×
              <select
                aria-label="播放速度"
                value={player.playbackRate}
                onChange={(e) => player.setPlaybackRate(Number(e.target.value))}
              >
                {SPEED_PRESETS.map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>声道平衡</summary>
              <div className="popover-menu above">
                <label>
                  左
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={player.stereoPan}
                    onChange={(e) =>
                      player.setStereoPan(e.target.valueAsNumber)
                    }
                  />
                  右
                </label>
                <button onClick={() => player.setStereoPan(0)}>恢复居中</button>
              </div>
            </details>
            <button
              title="依次设置 A 点、B 点和取消循环"
              onClick={
                player.abLoop.a === null
                  ? player.setAbPointA
                  : player.abLoop.b === null
                    ? player.setAbPointB
                    : player.clearAbLoop
              }
            >
              {player.abLoop.a === null
                ? 'A–B'
                : player.abLoop.b === null
                  ? '设置 B'
                  : '取消 A–B'}
            </button>
            <label>
              睡眠定时
              <select
                aria-label="睡眠定时"
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'off') player.clearSleepTimer();
                  else if (v === 'end') player.setSleepEndOfTrack();
                  else player.setSleepMinutes(Number(v));
                }}
              >
                <option disabled value="">
                  睡眠定时
                </option>
                {SLEEP_PRESETS.map((m) => (
                  <option value={m} key={m}>
                    {m} 分钟
                  </option>
                ))}
                <option value="end">本轨结束</option>
                <option value="off">取消定时</option>
              </select>
            </label>
          </div>
          {hasAnyStatusBadge && (
            <div className="np-bottom-left">
              <button
                type="button"
                className="np-status-chips"
                title="点击打开 ASMR 声效与定时设置"
                onClick={openAudioSettings}
              >
                {activeTrack.archivePath && (
                  <span className="np-micro-chip">
                    <Archive size={10} />
                    直读
                  </span>
                )}
                {activeTrack.remoteWorkCode && (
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
              </button>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Depth-of-Field Lyrics / Queue (exits out of grid flow via CSS) */}
        {renderSidePanel && (
          <div className={`np-right ${isSideExiting ? 'is-exiting' : ''}`}>
            {activeSideTab === 'lyrics' ? (
              <>
                <div
                  className="caption-modes"
                  role="group"
                  aria-label="字幕模式"
                >
                  <button
                    aria-pressed={options.captions === 'immersive'}
                    onClick={() => change({ captions: 'immersive' })}
                  >
                    沉浸
                  </button>
                  <button
                    aria-pressed={options.captions === 'clear'}
                    onClick={() => change({ captions: 'clear' })}
                  >
                    清晰
                  </button>
                  {player.subtitle && (
                    <small>{player.subtitle.format?.toUpperCase()}</small>
                  )}
                </div>
                <div
                  className="np-lyrics-scroll"
                  data-mode={options.captions}
                  data-align={options.align}
                  style={{
                    gap:
                      options.spacing === 'tight'
                        ? 8
                        : options.spacing === 'loose'
                          ? 32
                          : 19,
                  }}
                >
                  {!player.subtitle || player.subtitle.cues.length === 0 ? (
                    <div className="np-empty-lyrics">
                      <Captions size={38} />
                      <h3>当前音轨暂无同步字幕</h3>
                      <p>
                        MiruKiku 会自动匹配文件夹或压缩包内的同名 .lrc / .vtt /
                        .srt 字幕（支持 UTF-8 与
                        Shift_JIS），也可以直接挂载外挂字幕。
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
                          style={{ fontSize: options.size }}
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
              </>
            ) : (
              <div className="np-queue-scroll">
                <div className="np-queue-heading">
                  <span>正在播放队列</span>
                  <span className="np-queue-count">
                    {player.queue.length} 轨
                  </span>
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
                      <span className="np-queue-name">
                        {trackLabel(track.name, idx)}
                      </span>
                      {(track.matchedSubtitleId != null ||
                        track.mountedSubtitleName) && (
                        <span className="np-micro-chip">
                          {(
                            track.mountedSubtitleName ||
                            activeWork.files.find(
                              (f) => f.id === track.matchedSubtitleId,
                            )?.name
                          )
                            ?.split('.')
                            .pop()
                            ?.toUpperCase() || '字幕'}
                        </span>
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
          title={
            player.drawerTab === 'lyrics' ? '关闭同步字幕' : '显示同步字幕'
          }
          aria-label={
            player.drawerTab === 'lyrics' ? '关闭同步字幕' : '显示同步字幕'
          }
          aria-pressed={player.drawerTab === 'lyrics'}
          onClick={() => {
            if (!flipActiveRef.current) captureRects();
            player.setDrawerTab(
              player.drawerTab === 'lyrics' ? 'none' : 'lyrics',
            );
          }}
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
          aria-label={
            player.drawerTab === 'queue' ? '关闭播放队列' : '显示播放队列'
          }
          aria-pressed={player.drawerTab === 'queue'}
          onClick={() => {
            if (!flipActiveRef.current) captureRects();
            player.setDrawerTab(
              player.drawerTab === 'queue' ? 'none' : 'queue',
            );
          }}
        >
          <ListMusic size={18} />
        </button>
      </div>
    </section>
  );
}
