import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getTrackKey } from '../utils/trackKey';
import { api } from '../api/bridge';
import type {
  MediaEntry,
  ParsedSubtitle,
  SubtitleCue,
  WorkDetail,
} from '../types';

export type LoopMode = 'sequential' | 'list' | 'single' | 'shuffle';

export interface SleepTimerState {
  mode: 'off' | 'minutes' | 'end_of_track';
  remainingSec: number;
}

interface AudioPlayerContextValue {
  work: WorkDetail | null;
  queue: MediaEntry[];
  currentIndex: number;
  currentTrack: MediaEntry | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  preservesPitch: boolean;
  stereoPan: number; // -1.0 (L) to +1.0 (R)
  loopMode: LoopMode;
  abLoop: { a: number | null; b: number | null };
  sleepTimer: SleepTimerState;
  subtitle: ParsedSubtitle | null;
  activeCue: SubtitleCue | null;
  subtitleOffsetSec: number;
  drawerOpen: boolean;
  drawerTab: 'none' | 'lyrics' | 'queue';
  showFloatingLyric: boolean;

  playTrack: (
    work: WorkDetail,
    track: MediaEntry,
    queue: MediaEntry[],
    resumePosition?: number,
  ) => void;
  updateWork: (nextWork: WorkDetail) => void;
  togglePlay: () => void;
  seek: (sec: number) => void;
  skipBy: (deltaSec: number) => void;
  playNext: () => void;
  playPrev: () => void;
  selectQueueIndex: (idx: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setPlaybackRate: (r: number) => void;
  setPreservesPitch: (p: boolean) => void;
  setStereoPan: (pan: number) => void;
  cycleLoopMode: () => void;
  setAbPointA: () => void;
  setAbPointB: () => void;
  clearAbLoop: () => void;
  setSleepMinutes: (mins: number) => void;
  setSleepEndOfTrack: () => void;
  clearSleepTimer: () => void;
  selectSubtitleFile: (fileId: number | null) => Promise<void>;
  loadExternalSubtitle: (filePath: string) => Promise<void>;
  unmountCurrentSubtitle: () => Promise<void>;
  setSubtitleOffsetSec: (sec: number) => void;
  setDrawerOpen: (open: boolean) => void;
  setDrawerTab: (tab: 'none' | 'lyrics' | 'queue') => void;
  openDrawer: (tab?: 'none' | 'lyrics' | 'queue') => void;
  setShowFloatingLyric: (show: boolean) => void;
  closePlayer: () => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);

export function AudioPlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const sourceConnectedRef = useRef(false);

  const [work, setWork] = useState<WorkDetail | null>(null);
  const [queue, setQueue] = useState<MediaEntry[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.88);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1.0);
  const [preservesPitch, setPreservesPitchState] = useState(true);
  const [stereoPan, setStereoPanState] = useState(0);
  const [loopMode, setLoopMode] = useState<LoopMode>('list');
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null }>({
    a: null,
    b: null,
  });
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState>({
    mode: 'off',
    remainingSec: 0,
  });
  const [subtitle, setSubtitle] = useState<ParsedSubtitle | null>(null);
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'none' | 'lyrics' | 'queue'>(
    'lyrics',
  );
  const [showFloatingLyric, setShowFloatingLyric] = useState(true);

  const pendingSeekRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const sourceVersion = useRef<symbol | null>(null);
  const subtitleVersion = useRef<symbol | null>(null);

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length
      ? queue[currentIndex]
      : null;

  const trackKey = getTrackKey(currentTrack);
  const sourceUrl = currentTrack?.mediaUrl;

  // Initialize hidden <audio> element once
  useEffect(() => {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'metadata';
    audioRef.current = el;
    return () => {
      el.pause();
      el.src = '';
    };
  }, []);

  // Ensure Web Audio graph (StereoPannerNode + GainNode) is lazily attached when user interacts
  const ensureAudioGraph = useCallback(() => {
    const el = audioRef.current;
    if (!el || sourceConnectedRef.current) return;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const src = ctx.createMediaElementSource(el);
      const panner = ctx.createStereoPanner();
      const gain = ctx.createGain();
      src.connect(panner);
      panner.connect(gain);
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      pannerRef.current = panner;
      gainRef.current = gain;
      sourceConnectedRef.current = true;
    } catch {
      // Fallback to native HTMLAudioElement output
    }
  }, []);

  const persistProgress = useCallback(
    (incrementPlay = false) => {
      if (
        !work ||
        !currentTrack ||
        !audioRef.current ||
        work.id <= 0 ||
        currentTrack.id <= 0
      ) {
        return;
      }
      const pos = audioRef.current.currentTime;
      if (!Number.isFinite(pos)) return;
      void api
        .saveMediaProgress(work.id, currentTrack.id, pos, incrementPlay)
        .catch(() => {});
    },
    [work, currentTrack],
  );

  // Sync audio element settings
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    // Standard + vendor-prefixed pitch preservation
    const anyEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    anyEl.preservesPitch = preservesPitch;
    anyEl.webkitPreservesPitch = preservesPitch;
  }, [playbackRate, preservesPitch]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const effective = muted ? 0 : volume;
    if (gainRef.current) {
      gainRef.current.gain.value = effective;
      el.volume = 1;
    } else {
      el.volume = Math.min(1, Math.max(0, effective));
    }
  }, [volume, muted]);

  useEffect(() => {
    if (pannerRef.current) {
      pannerRef.current.pan.value = stereoPan;
    }
  }, [stereoPan]);

  // Read the current metadata at load time. A title edit or subtitle mount
  // must not restart the audio or reset the user's seek position.
  const loadSource = useEffectEvent((el: HTMLAudioElement, url: string) => {
    if (!currentTrack) return;
    const version = Symbol();
    sourceVersion.current = version;
    const request = Symbol();
    subtitleVersion.current = request;
    const position = pendingSeekRef.current ?? 0;
    setAbLoop({ a: null, b: null });
    setSubtitleOffsetSec(0);
    setSubtitle(null);
    setCurrentTime(position);
    setDuration(currentTrack.durationSec ?? 0);

    el.src = url;
    el.load();

    const subtitleId = currentTrack.matchedSubtitleId;
    let pending: Promise<ParsedSubtitle> | undefined;
    if (currentTrack.mountedSubtitlePath) {
      pending = api.parseExternalSubtitle(currentTrack.mountedSubtitlePath);
    } else if (subtitleId && subtitleId > 0) {
      pending = api.getSubtitleCues(subtitleId);
    } else if (subtitleId && subtitleId < 0) {
      const sub = work?.files.find((f) => f.id === subtitleId);
      if (sub?.remoteWorkCode && sub.remoteOptimizedName) {
        pending = api.dlsiteGetPlaySubtitle(
          sub.remoteWorkCode,
          sub.remoteOptimizedName,
          sub.name,
          sub.remoteRevision,
        );
      }
    }
    void pending
      ?.then((parsed) => {
        if (subtitleVersion.current === request) setSubtitle(parsed);
      })
      .catch(() => {});

    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    void el
      .play()
      .then(() => {
        if (sourceVersion.current !== version) return;
        setIsPlaying(true);
        if (work && work.id > 0 && currentTrack.id > 0) {
          void api
            .saveMediaProgress(work.id, currentTrack.id, position, true)
            .catch(() => {});
        }
      })
      .catch(() => {
        if (sourceVersion.current === version) setIsPlaying(false);
      });
  });

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !trackKey || !sourceUrl) return;
    loadSource(el, sourceUrl);
    return () => {
      // Ignore results from a previous source, including A → B → A switches.
      sourceVersion.current = null;
      subtitleVersion.current = null;
    };
  }, [trackKey, sourceUrl]);

  useEffect(() => {
    if ('mediaSession' in navigator && work && currentTrack) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.name,
        artist: work.cvs.join(' / ') || work.circleName || 'MiruKiku',
        album: work.title,
        artwork: work.coverUrl ? [{ src: work.coverUrl }] : [],
      });
    }
  }, [work, currentTrack]);

  // Audio events (timeupdate, A-B loop check, ended, periodic progress saving)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const onLoadedMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
      if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
        const target = Math.min(
          pendingSeekRef.current,
          Math.max(0, (el.duration || 99999) - 2),
        );
        el.currentTime = target;
        setCurrentTime(target);
        pendingSeekRef.current = null;
      }
    };

    const onTimeUpdate = () => {
      const t = el.currentTime;
      setCurrentTime(t);

      // A-B Loop enforcement
      if (
        abLoop.a !== null &&
        abLoop.b !== null &&
        abLoop.b > abLoop.a + 0.25 &&
        t >= abLoop.b
      ) {
        el.currentTime = abLoop.a;
        setCurrentTime(abLoop.a);
        return;
      }

      // Save progress every 5 seconds
      const now = Date.now();
      if (now - lastSavedAtRef.current >= 5000 && !el.paused) {
        lastSavedAtRef.current = now;
        persistProgress(false);
      }
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      persistProgress(false);
    };

    const onEnded = () => {
      if (sleepTimer.mode === 'end_of_track') {
        setSleepTimer({ mode: 'off', remainingSec: 0 });
        setIsPlaying(false);
        return;
      }
      if (queue.length === 0) return;
      let next = currentIndex + 1;
      if (loopMode === 'single') {
        next = currentIndex;
      } else if (loopMode === 'shuffle') {
        next = Math.floor(Math.random() * queue.length);
      } else if (loopMode === 'list') {
        next %= queue.length;
      }
      if (next >= queue.length) {
        setIsPlaying(false);
      } else if (next === currentIndex) {
        // Re-selecting the same index would not trigger the source effect.
        el.currentTime = 0;
        setCurrentTime(0);
        const version = sourceVersion.current;
        void el.play().catch(() => {
          if (version === sourceVersion.current) setIsPlaying(false);
        });
      } else {
        setCurrentIndex(next);
      }
    };

    el.addEventListener('loadedmetadata', onLoadedMeta);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnded);
    return () => {
      el.removeEventListener('loadedmetadata', onLoadedMeta);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnded);
    };
  }, [
    abLoop,
    loopMode,
    queue.length,
    currentIndex,
    sleepTimer.mode,
    persistProgress,
  ]);

  // Sleep timer countdown with 5-second smooth fade-out
  useEffect(() => {
    if (sleepTimer.mode !== 'minutes') return;
    const id = window.setInterval(() => {
      setSleepTimer((prev) => {
        if (prev.mode !== 'minutes') return prev;
        const nextSec = prev.remainingSec - 1;
        const el = audioRef.current;
        if (nextSec <= 5 && nextSec > 0 && el) {
          const fadeFactor = nextSec / 5;
          if (gainRef.current) {
            gainRef.current.gain.value = (muted ? 0 : volume) * fadeFactor;
          } else {
            el.volume = Math.min(1, (muted ? 0 : volume) * fadeFactor);
          }
        }
        if (nextSec <= 0) {
          if (el) {
            el.pause();
            // Restore volume after pausing so next manual play isn't silent
            if (gainRef.current) {
              gainRef.current.gain.value = muted ? 0 : volume;
            } else {
              el.volume = Math.min(1, muted ? 0 : volume);
            }
          }
          return { mode: 'off', remainingSec: 0 };
        }
        return { mode: 'minutes', remainingSec: nextSec };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimer.mode, volume, muted]);

  const playTrack = useCallback(
    (
      nextWork: WorkDetail,
      track: MediaEntry,
      nextQueue: MediaEntry[],
      resumePosition = 0,
    ) => {
      const effectiveQueue = nextQueue.length > 0 ? nextQueue : [track];
      const idx = Math.max(
        0,
        effectiveQueue.findIndex((t) => getTrackKey(t) === getTrackKey(track)),
      );
      pendingSeekRef.current = resumePosition > 1 ? resumePosition : null;
      setWork(nextWork);
      setQueue(effectiveQueue);
      setCurrentIndex(idx);
    },
    [],
  );

  const updateWork = useCallback((nextWork: WorkDetail) => {
    setWork((prev) => (prev && prev.id === nextWork.id ? nextWork : prev));
  }, []);

  const openDrawer = useCallback((tab?: 'none' | 'lyrics' | 'queue') => {
    if (tab) setDrawerTab(tab);
    setDrawerOpen(true);
  }, []);

  const resumePlayback = useCallback(() => {
    const el = audioRef.current;
    if (!el || !currentTrack) return;
    const version = sourceVersion.current;
    const mediaUrl = currentTrack.mediaUrl;
    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }

    const savedTime =
      Number.isFinite(el.currentTime) && el.currentTime > 0
        ? el.currentTime
        : currentTime;

    const needsReload =
      Boolean(mediaUrl) &&
      (Boolean(el.error) || (el.readyState === 0 && el.src !== mediaUrl));

    if (needsReload && mediaUrl) {
      pendingSeekRef.current =
        savedTime > 1 ? savedTime : pendingSeekRef.current;
      el.src = mediaUrl;
      el.load();
    }

    const attemptPlay = () =>
      el.play().then(() => {
        if (sourceVersion.current === version) {
          setIsPlaying(true);
        }
      });

    void attemptPlay().catch(() => {
      // Retry once in case an online DLsite Play stream dropped while paused
      if (sourceVersion.current !== version) return;
      if (!mediaUrl) {
        setIsPlaying(false);
        return;
      }
      const retryTime =
        Number.isFinite(el.currentTime) && el.currentTime > 0
          ? el.currentTime
          : savedTime;
      pendingSeekRef.current = retryTime > 1 ? retryTime : null;
      el.src = mediaUrl;
      el.load();
      void el
        .play()
        .then(() => {
          if (sourceVersion.current === version) {
            setIsPlaying(true);
          }
        })
        .catch(() => {
          if (sourceVersion.current === version) {
            setIsPlaying(false);
          }
        });
    });
  }, [currentTrack, currentTime, ensureAudioGraph]);

  const pausePlayback = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !currentTrack) return;
    if (el.paused) {
      resumePlayback();
    } else {
      pausePlayback();
    }
  }, [currentTrack, resumePlayback, pausePlayback]);

  const seek = useCallback(
    (sec: number) => {
      const el = audioRef.current;
      if (!el) return;
      const clamped = Math.max(
        0,
        Math.min(sec, el.duration || duration || sec),
      );
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration],
  );

  const skipBy = useCallback(
    (delta: number) => {
      const el = audioRef.current;
      if (!el) return;
      seek(el.currentTime + delta);
    },
    [seek],
  );

  const playNext = useCallback(() => {
    if (queue.length === 0) return;
    persistProgress(false);
    if (loopMode === 'shuffle') {
      setCurrentIndex(Math.floor(Math.random() * queue.length));
    } else {
      setCurrentIndex((i) => (i + 1) % queue.length);
    }
  }, [queue.length, loopMode, persistProgress]);

  const playPrev = useCallback(() => {
    const el = audioRef.current;
    if (el && el.currentTime > 4) {
      el.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (queue.length === 0) return;
    persistProgress(false);
    setCurrentIndex((i) => (i - 1 + queue.length) % queue.length);
  }, [queue.length, persistProgress]);

  const selectQueueIndex = useCallback(
    (idx: number) => {
      if (idx >= 0 && idx < queue.length) {
        persistProgress(false);
        pendingSeekRef.current = null;
        setCurrentIndex(idx);
      }
    },
    [queue.length, persistProgress],
  );

  const cycleLoopMode = useCallback(() => {
    setLoopMode((m) =>
      m === 'list'
        ? 'single'
        : m === 'single'
          ? 'shuffle'
          : m === 'shuffle'
            ? 'sequential'
            : 'list',
    );
  }, []);

  const setAbPointA = useCallback(() => {
    const t = audioRef.current?.currentTime ?? currentTime;
    setAbLoop((prev) => ({
      a: t,
      b: prev.b !== null && prev.b > t ? prev.b : null,
    }));
  }, [currentTime]);

  const setAbPointB = useCallback(() => {
    const t = audioRef.current?.currentTime ?? currentTime;
    setAbLoop((prev) => {
      const a = prev.a ?? 0;
      if (t <= a + 0.3) return prev;
      return { a, b: t };
    });
  }, [currentTime]);

  const clearAbLoop = useCallback(() => {
    setAbLoop({ a: null, b: null });
  }, []);

  const selectSubtitleFile = useCallback(
    async (fileId: number | null) => {
      const request = Symbol();
      subtitleVersion.current = request;
      if (fileId === null) {
        setSubtitle(null);
        return;
      }
      if (fileId < 0 && work) {
        const subEntry = work.files.find((f) => f.id === fileId);
        if (subEntry?.remoteWorkCode && subEntry.remoteOptimizedName) {
          const parsed = await api.dlsiteGetPlaySubtitle(
            subEntry.remoteWorkCode,
            subEntry.remoteOptimizedName,
            subEntry.name,
            subEntry.remoteRevision,
          );
          if (request === subtitleVersion.current) setSubtitle(parsed);
        }
        return;
      }
      const parsed = await api.getSubtitleCues(fileId);
      if (request === subtitleVersion.current) setSubtitle(parsed);
    },
    [work],
  );

  const loadExternalSubtitle = useCallback(
    async (filePath: string) => {
      const request = Symbol();
      subtitleVersion.current = request;
      const parsed = await api.parseExternalSubtitle(filePath);
      if (request !== subtitleVersion.current) return;
      setSubtitle(parsed);
      if (work && currentTrack) {
        const workKey =
          work.workCode?.trim().toUpperCase() || `local:${work.id}`;
        try {
          const mounted = await api.mountSubtitleForTrack(
            workKey,
            currentTrack.virtualPath,
            filePath,
          );
          if (request !== subtitleVersion.current) return;
          setQueue((prev) =>
            prev.map((t) =>
              t.virtualPath === currentTrack.virtualPath
                ? {
                    ...t,
                    mountedSubtitlePath: mounted.subtitlePath,
                    mountedSubtitleName: mounted.subtitleName,
                  }
                : t,
            ),
          );
          setWork((prev) =>
            prev
              ? {
                  ...prev,
                  files: prev.files.map((f) =>
                    f.virtualPath === currentTrack.virtualPath
                      ? {
                          ...f,
                          mountedSubtitlePath: mounted.subtitlePath,
                          mountedSubtitleName: mounted.subtitleName,
                        }
                      : f,
                  ),
                }
              : prev,
          );
        } catch {
          // Non-fatal: subtitle still plays for current session
        }
      }
    },
    [work, currentTrack],
  );

  const unmountCurrentSubtitle = useCallback(async () => {
    if (!work || !currentTrack) return;
    const workKey = work.workCode?.trim().toUpperCase() || `local:${work.id}`;
    const request = Symbol();
    subtitleVersion.current = request;
    await api.unmountSubtitleForTrack(workKey, currentTrack.virtualPath);
    if (request !== subtitleVersion.current) return;
    setSubtitle(null);
    setQueue((prev) =>
      prev.map((t) =>
        t.virtualPath === currentTrack.virtualPath
          ? { ...t, mountedSubtitlePath: null, mountedSubtitleName: null }
          : t,
      ),
    );
    setWork((prev) =>
      prev
        ? {
            ...prev,
            files: prev.files.map((f) =>
              f.virtualPath === currentTrack.virtualPath
                ? { ...f, mountedSubtitlePath: null, mountedSubtitleName: null }
                : f,
            ),
          }
        : prev,
    );
  }, [work, currentTrack]);

  const closePlayer = useCallback(() => {
    persistProgress(false);
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.src = '';
    }
    setWork(null);
    setQueue([]);
    setCurrentIndex(-1);
    setSubtitle(null);
    setIsPlaying(false);
    setDrawerOpen(false);
  }, [persistProgress]);

  // Compute active synced subtitle cue
  const activeCue = useMemo(() => {
    if (!subtitle || subtitle.cues.length === 0) return null;
    const t = currentTime - subtitleOffsetSec;
    for (let i = subtitle.cues.length - 1; i >= 0; i--) {
      const c = subtitle.cues[i];
      if (t >= c.startSec && t <= c.endSec + 0.15) {
        return c;
      }
    }
    return null;
  }, [subtitle, currentTime, subtitleOffsetSec]);

  // Wire OS Media Session action handlers with explicit play / pause actions
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.setActionHandler('play', resumePlayback);
    navigator.mediaSession.setActionHandler('pause', pausePlayback);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
    navigator.mediaSession.setActionHandler('previoustrack', playPrev);
  }, [resumePlayback, pausePlayback, playNext, playPrev]);

  const value: AudioPlayerContextValue = {
    work,
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    muted,
    playbackRate,
    preservesPitch,
    stereoPan,
    loopMode,
    abLoop,
    sleepTimer,
    subtitle,
    activeCue,
    subtitleOffsetSec,
    drawerOpen,
    drawerTab,
    showFloatingLyric,

    playTrack,
    updateWork,
    togglePlay,
    seek,
    skipBy,
    playNext,
    playPrev,
    selectQueueIndex,
    setVolume: setVolumeState,
    toggleMute: () => setMuted((m) => !m),
    setPlaybackRate: setPlaybackRateState,
    setPreservesPitch: setPreservesPitchState,
    setStereoPan: setStereoPanState,
    cycleLoopMode,
    setAbPointA,
    setAbPointB,
    clearAbLoop,
    setSleepMinutes: (mins: number) =>
      setSleepTimer({ mode: 'minutes', remainingSec: Math.max(60, mins * 60) }),
    setSleepEndOfTrack: () =>
      setSleepTimer({ mode: 'end_of_track', remainingSec: 0 }),
    clearSleepTimer: () => setSleepTimer({ mode: 'off', remainingSec: 0 }),
    selectSubtitleFile,
    loadExternalSubtitle,
    unmountCurrentSubtitle,
    setSubtitleOffsetSec,
    setDrawerOpen,
    setDrawerTab,
    openDrawer,
    setShowFloatingLyric,
    closePlayer,
  };

  return (
    <AudioPlayerContext.Provider value={value}>
      {children}
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer() {
  const ctx = useContext(AudioPlayerContext);
  if (!ctx) {
    throw new Error('useAudioPlayer must be used within AudioPlayerProvider');
  }
  return ctx;
}
