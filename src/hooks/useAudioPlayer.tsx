import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { PlaybackContext } from './playback';
import { api } from '../api/bridge';
import type {
  MediaEntry,
  ParsedSubtitle,
  SubtitleCue,
  WorkDetail,
} from '../types';

export type LoopMode = 'sequential' | 'list' | 'single';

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
  shuffle: boolean;
  toggleShuffle: () => void;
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
  const lastTime = useRef(0);
  useLayoutEffect(() => {
    lastTime.current = currentTime;
  }, [currentTime]);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.88);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1.0);
  const [preservesPitch, setPreservesPitchState] = useState(true);
  const [stereoPan, setStereoPanState] = useState(0);
  const [loopMode, setLoopMode] = useState<LoopMode>('list');
  const [shuffle, setShuffle] = useState(false);
  // One shuffled pass per queue. The current item is excluded until a new pass.
  const shuffled = useRef<number[]>([]);
  const played = useRef<number[]>([]);
  const resetShuffle = useCallback(() => {
    shuffled.current = [];
    played.current = [];
  }, []);
  const shuffleNext = useCallback(
    (automatic: boolean) => {
      if (shuffled.current.length === 0) {
        if (
          automatic &&
          loopMode === 'sequential' &&
          (queue.length <= 1 || played.current.length)
        )
          return -1;
        shuffled.current = Array.from(
          { length: queue.length },
          (_, i) => i,
        ).filter((i) => i !== currentIndex);
      }
      const [next] = shuffled.current.splice(
        Math.floor(Math.random() * shuffled.current.length),
        1,
      );
      played.current = [
        ...played.current.slice(-Math.max(1, queue.length)),
        currentIndex,
      ];
      return next ?? currentIndex;
    },
    [queue.length, currentIndex, loopMode],
  );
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
  const playbackGeneration = useRef(0);
  const subtitleGeneration = useRef(0);
  const [playRequest, setPlayRequest] = useState(0);

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length
      ? queue[currentIndex]
      : null;

  // Cloud file IDs are only unique inside a single work's file tree.
  const sourceUrl = currentTrack?.mediaUrl;
  const sourceId = currentTrack?.id;

  // Initialize hidden <audio> element once
  useEffect(() => {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'metadata';
    audioRef.current = el;
    return () => {
      el.pause();
      el.src = '';
      audioRef.current = null;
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

  const fade =
    sleepTimer.mode === 'minutes'
      ? Math.min(1, sleepTimer.remainingSec / 5)
      : 1;
  const effective = muted ? 0 : volume * fade;
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (gainRef.current) {
      gainRef.current.gain.value = effective;
      el.volume = 1;
    } else {
      el.volume = Math.min(1, Math.max(0, effective));
    }
  }, [effective, sourceUrl, playRequest]);

  useEffect(() => {
    if (pannerRef.current) {
      pannerRef.current.pan.value = stereoPan;
    }
  }, [stereoPan]);

  // Metadata edits and subtitle mounts must not reload an already playing stream.
  const loadTrack = useEffectEvent(() => {
    const generation = ++playbackGeneration.current;
    const subtitleRequest = ++subtitleGeneration.current;
    const acceptSubtitle = (parsed: ParsedSubtitle) => {
      if (audioRef.current && subtitleGeneration.current === subtitleRequest)
        setSubtitle(parsed);
    };
    const el = audioRef.current;
    if (!el || !currentTrack) return;
    if (!currentTrack.mediaUrl) {
      el.pause();
      el.removeAttribute('src');
      setIsPlaying(false);
      setSubtitle(null);
      return;
    }
    const initialPosition = pendingSeekRef.current ?? 0;

    setAbLoop({ a: null, b: null });
    setSubtitleOffsetSec(0);
    setSubtitle(null);
    setCurrentTime(pendingSeekRef.current ?? 0);
    setDuration(currentTrack.durationSec ?? 0);

    el.src = currentTrack.mediaUrl;
    el.load();

    // Auto-fetch mounted subtitle first, then matched local/cloud subtitle
    if (currentTrack.mountedSubtitlePath) {
      api
        .parseExternalSubtitle(currentTrack.mountedSubtitlePath)
        .then(acceptSubtitle)
        .catch(() => {});
    } else if (
      currentTrack.matchedSubtitleId &&
      currentTrack.matchedSubtitleId > 0
    ) {
      api
        .getSubtitleCues(currentTrack.matchedSubtitleId)
        .then(acceptSubtitle)
        .catch(() => {});
    } else if (
      currentTrack.matchedSubtitleId &&
      currentTrack.matchedSubtitleId < 0 &&
      work
    ) {
      const subEntry = work.files.find(
        (f) => f.id === currentTrack.matchedSubtitleId,
      );
      if (subEntry?.remoteWorkCode && subEntry.remoteOptimizedName) {
        api
          .dlsiteGetPlaySubtitle(
            subEntry.remoteWorkCode,
            subEntry.remoteOptimizedName,
            subEntry.name,
            subEntry.remoteRevision,
          )
          .then(acceptSubtitle)
          .catch(() => {});
      }
    }

    ensureAudioGraph();
    if (gainRef.current) {
      gainRef.current.gain.value = effective;
      el.volume = 1;
    }
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume();
    }

    el.play()
      .then(() => {
        if (
          audioRef.current !== el ||
          generation !== playbackGeneration.current
        )
          return;
        setIsPlaying(true);
        if (work && work.id > 0 && currentTrack.id > 0) {
          void api
            .saveMediaProgress(
              work.id,
              currentTrack.id,
              el.currentTime || initialPosition,
              true,
            )
            .catch(() => {});
        }
      })
      .catch(() => {
        if (generation === playbackGeneration.current) setIsPlaying(false);
      });

    // Update OS Media Session API
    if ('mediaSession' in navigator && work) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.name,
        artist: work.cvs.join(' / ') || work.circleName || 'MiruKiku',
        album: work.title,
        artwork: work.coverUrl ? [{ src: work.coverUrl }] : [],
      });
    }
  });

  useEffect(() => {
    loadTrack();
  }, [sourceUrl, sourceId, playRequest]);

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
      const next =
        loopMode === 'single'
          ? currentIndex
          : shuffle
            ? shuffleNext(true)
            : currentIndex + 1 < queue.length
              ? currentIndex + 1
              : loopMode === 'list'
                ? 0
                : -1;
      if (next === currentIndex) {
        el.currentTime = 0;
        setCurrentTime(0);
        void el.play().catch(() => setIsPlaying(false));
      } else if (next >= 0) {
        pendingSeekRef.current = null;
        setCurrentIndex(next);
      } else {
        setIsPlaying(false);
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
    shuffle,
    shuffleNext,
    loopMode,
    queue.length,
    currentIndex,
    sleepTimer.mode,
    persistProgress,
  ]);

  // A deadline also handles timer throttling while the app is in the background.
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null);
  useEffect(() => {
    if (sleepTimer.mode !== 'minutes' || sleepDeadline === null) return;
    const id = window.setInterval(() => {
      const remainingSec = Math.ceil((sleepDeadline - Date.now()) / 1000);
      if (remainingSec <= 0) {
        audioRef.current?.pause();
        setSleepTimer({ mode: 'off', remainingSec: 0 });
      } else {
        setSleepTimer({ mode: 'minutes', remainingSec });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimer.mode, sleepDeadline]);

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
        effectiveQueue.findIndex((t) => t.id === track.id),
      );
      pendingSeekRef.current = resumePosition > 1 ? resumePosition : null;
      setPlayRequest((n) => n + 1);
      setWork(nextWork);
      resetShuffle();
      setQueue(effectiveQueue);
      setCurrentIndex(idx);
    },
    [resetShuffle],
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
    const generation = playbackGeneration.current;
    const mediaUrl = currentTrack.mediaUrl;
    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }

    const savedTime =
      Number.isFinite(el.currentTime) && el.currentTime > 0
        ? el.currentTime
        : lastTime.current;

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
        if (generation === playbackGeneration.current) {
          setIsPlaying(true);
        }
      });

    void attemptPlay().catch(() => {
      // Retry once in case an online DLsite Play stream dropped while paused
      if (generation !== playbackGeneration.current) return;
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
          if (generation === playbackGeneration.current) {
            setIsPlaying(true);
          }
        })
        .catch(() => {
          if (generation === playbackGeneration.current) {
            setIsPlaying(false);
          }
        });
    });
  }, [currentTrack, ensureAudioGraph]);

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
    pendingSeekRef.current = null;
    const next = shuffle
      ? shuffleNext(false)
      : (currentIndex + 1) % queue.length;
    if (next === currentIndex) setPlayRequest((n) => n + 1);
    setCurrentIndex(next);
  }, [currentIndex, queue.length, shuffle, shuffleNext, persistProgress]);

  const playPrev = useCallback(() => {
    const el = audioRef.current;
    if (el && el.currentTime > 4) {
      el.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (queue.length === 0) return;
    persistProgress(false);
    pendingSeekRef.current = null;
    const prev = shuffle ? played.current.pop() : undefined;
    if (prev != null && prev !== currentIndex)
      shuffled.current.push(currentIndex);
    if (queue.length === 1) setPlayRequest((n) => n + 1);
    setCurrentIndex((i) => prev ?? (i - 1 + queue.length) % queue.length);
  }, [currentIndex, queue.length, shuffle, persistProgress]);

  const selectQueueIndex = useCallback(
    (idx: number) => {
      if (idx >= 0 && idx < queue.length) {
        persistProgress(false);
        pendingSeekRef.current = null;
        resetShuffle();
        if (idx === currentIndex) setPlayRequest((n) => n + 1);
        setCurrentIndex(idx);
      }
    },
    [currentIndex, queue.length, persistProgress, resetShuffle],
  );

  const cycleLoopMode = useCallback(() => {
    setLoopMode((m) =>
      m === 'list' ? 'single' : m === 'single' ? 'sequential' : 'list',
    );
  }, []);

  const setAbPointA = useCallback(() => {
    const t = audioRef.current?.currentTime ?? lastTime.current;
    setAbLoop((prev) => ({
      a: t,
      b: prev.b !== null && prev.b > t ? prev.b : null,
    }));
  }, []);

  const setAbPointB = useCallback(() => {
    const t = audioRef.current?.currentTime ?? lastTime.current;
    setAbLoop((prev) => {
      const a = prev.a ?? 0;
      if (t <= a + 0.3) return prev;
      return { a, b: t };
    });
  }, []);

  const clearAbLoop = useCallback(() => {
    setAbLoop({ a: null, b: null });
  }, []);

  const selectSubtitleFile = useCallback(
    async (fileId: number | null) => {
      const request = ++subtitleGeneration.current;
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
          if (request === subtitleGeneration.current) setSubtitle(parsed);
        }
        return;
      }
      const parsed = await api.getSubtitleCues(fileId);
      if (request === subtitleGeneration.current) setSubtitle(parsed);
    },
    [work],
  );

  const loadExternalSubtitle = useCallback(
    async (filePath: string) => {
      const request = ++subtitleGeneration.current;
      const parsed = await api.parseExternalSubtitle(filePath);
      if (request !== subtitleGeneration.current) return;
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
          if (request !== subtitleGeneration.current) return;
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
    const request = ++subtitleGeneration.current;
    await api.unmountSubtitleForTrack(workKey, currentTrack.virtualPath);
    if (request !== subtitleGeneration.current) return;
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

  const controls = useMemo(
    () => ({
      work,
      currentTrack,
      volume,
      muted,
      drawerOpen,
      drawerTab,
      playTrack,
      updateWork,
      togglePlay,
      playNext,
      playPrev,
      skipBy,
      setVolume: setVolumeState,
      toggleMute: () => setMuted((m) => !m),
      setDrawerOpen,
      openDrawer,
      setDrawerTab,
      setAbPointA,
      setAbPointB,
      clearAbLoop,
    }),
    [
      work,
      currentTrack,
      volume,
      muted,
      drawerOpen,
      drawerTab,
      playTrack,
      updateWork,
      togglePlay,
      playNext,
      playPrev,
      skipBy,
      openDrawer,
      setAbPointA,
      setAbPointB,
      clearAbLoop,
    ],
  );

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
    shuffle,
    toggleShuffle: () => {
      resetShuffle();
      setShuffle((v) => !v);
    },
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
    toggleMute: controls.toggleMute,
    setPlaybackRate: setPlaybackRateState,
    setPreservesPitch: setPreservesPitchState,
    setStereoPan: setStereoPanState,
    cycleLoopMode,
    setAbPointA,
    setAbPointB,
    clearAbLoop,
    setSleepMinutes: (mins: number) => {
      const remainingSec = Math.max(60, mins * 60);
      setSleepDeadline(Date.now() + remainingSec * 1000);
      setSleepTimer({ mode: 'minutes', remainingSec });
    },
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
      <PlaybackContext.Provider value={controls}>
        {children}
      </PlaybackContext.Provider>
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
