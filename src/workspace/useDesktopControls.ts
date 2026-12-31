import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { api } from '../api/bridge';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { AppSettings } from '../types';
import { eventToShortcutCombo, resolveShortcuts } from '../utils/shortcuts';
import { getTrackKey } from '../utils/trackKey';
import { useTauriEvent } from './useTauriEvent';
import type { Notify } from './useToasts';

interface DesktopControls {
  shortcuts: AppSettings['shortcuts'];
  anyModalOpen: boolean;
  onResume: () => Promise<void>;
  onOpenSettings: () => void;
  onFocusSearch: () => void;
  onToggleSidebar: () => void;
  pushToast: Notify;
}

export function useDesktopControls({
  shortcuts,
  anyModalOpen,
  onResume,
  onOpenSettings,
  onFocusSearch,
  onToggleSidebar,
  pushToast,
}: DesktopControls) {
  const player = useAudioPlayer();
  // Sync playback state & progress to Windows 10/11 taskbar thumbnail toolbar + icon progress
  const lastTaskbarSyncRef = useRef<{
    hasTrack: boolean;
    isPlaying: boolean;
    trackKey: string | null;
    sentAt: number;
    ratio: number;
  }>({
    hasTrack: false,
    isPlaying: false,
    trackKey: null,
    sentAt: 0,
    ratio: 0,
  });

  useEffect(() => {
    const hasTrack = Boolean(player.currentTrack && player.work);
    const ratio =
      hasTrack && player.duration > 0
        ? Math.min(1, Math.max(0, player.currentTime / player.duration))
        : 0;
    const now = Date.now();
    const prev = lastTaskbarSyncRef.current;
    const trackKey = getTrackKey(player.currentTrack);
    const stateChanged =
      prev.hasTrack !== hasTrack ||
      prev.isPlaying !== player.isPlaying ||
      prev.trackKey !== trackKey;
    const ratioJumped = Math.abs(prev.ratio - ratio) >= 0.04;
    if (!stateChanged && !ratioJumped && now - prev.sentAt < 900) return;

    lastTaskbarSyncRef.current = {
      hasTrack,
      isPlaying: player.isPlaying,
      trackKey,
      sentAt: now,
      ratio,
    };
    void api.updateTaskbarPlayback({
      hasTrack,
      isPlaying: player.isPlaying,
      progressRatio: ratio,
      title: hasTrack && player.currentTrack ? player.currentTrack.name : null,
    });
  }, [
    player.currentTrack,
    player.work,
    player.isPlaying,
    player.currentTime,
    player.duration,
  ]);

  const togglePlay = () => {
    if (player.currentTrack) player.togglePlay();
    else void onResume();
  };
  useTauriEvent<string>('player:native-action', (action) => {
    if (action === 'toggle_play') togglePlay();
    else if (player.currentTrack && action === 'prev') player.playPrev();
    else if (player.currentTrack && action === 'next') player.playNext();
  });

  // Customizable In-App Keyboard Shortcuts
  const effectiveShortcuts = useMemo(
    () => resolveShortcuts(shortcuts),
    [shortcuts],
  );

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (anyModalOpen) return;
    const target = e.target;
    const isTyping =
      target instanceof HTMLElement &&
      Boolean(
        target.closest(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
        ),
      );

    // Ctrl+, (or Cmd+,) opens Settings
    if (!isTyping && (e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      onOpenSettings();
      return;
    }

    const combo = eventToShortcutCombo(e);
    if (!combo) return;

    // Always allow focusSearch shortcut (default Ctrl+K)
    if (
      effectiveShortcuts.focusSearch &&
      combo === effectiveShortcuts.focusSearch
    ) {
      e.preventDefault();
      onFocusSearch();
      window.setTimeout(() => {
        document.getElementById('dedicated-search-input')?.focus();
      }, 40);
      return;
    }

    if (isTyping) return;

    const match = (id: keyof typeof effectiveShortcuts) =>
      Boolean(effectiveShortcuts[id] && effectiveShortcuts[id] === combo);

    if (match('togglePlay')) {
      e.preventDefault();
      togglePlay();
    } else if (match('prevTrack')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.playPrev();
    } else if (match('nextTrack')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.playNext();
    } else if (match('seekBack')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.skipBy(-10);
    } else if (match('seekForward')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.skipBy(10);
    } else if (match('volumeUp')) {
      e.preventDefault();
      if (player.muted) player.toggleMute();
      player.setVolume(
        Math.min(1.5, Number((player.volume + 0.05).toFixed(2))),
      );
    } else if (match('volumeDown')) {
      e.preventDefault();
      player.setVolume(Math.max(0, Number((player.volume - 0.05).toFixed(2))));
    } else if (match('toggleMute')) {
      e.preventDefault();
      player.toggleMute();
    } else if (match('toggleNowPlaying')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.setDrawerOpen(!player.drawerOpen);
    } else if (match('toggleLyricsPanel')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      if (!player.drawerOpen) {
        player.openDrawer('lyrics');
      } else {
        player.setDrawerTab(player.drawerTab === 'lyrics' ? 'none' : 'lyrics');
      }
    } else if (match('toggleSidebar')) {
      e.preventDefault();
      onToggleSidebar();
    } else if (match('abPointA')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.setAbPointA();
      pushToast('已设 A-B 循环起点 A', 'info');
    } else if (match('abPointB')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.setAbPointB();
      pushToast('已设 A-B 循环终点 B', 'info');
    } else if (match('abClear')) {
      if (!player.currentTrack) return;
      e.preventDefault();
      player.clearAbLoop();
      pushToast('已清除 A-B 循环', 'info');
    }
  });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);
}
