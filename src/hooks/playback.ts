import { createContext, useContext } from 'react';
import type { useAudioPlayer } from './useAudioPlayer';

// The library needs transport controls and track identity, never the running clock.
type PlaybackControls = Pick<
  ReturnType<typeof useAudioPlayer>,
  | 'work'
  | 'currentTrack'
  | 'volume'
  | 'muted'
  | 'drawerOpen'
  | 'drawerTab'
  | 'playTrack'
  | 'updateWork'
  | 'togglePlay'
  | 'playNext'
  | 'playPrev'
  | 'skipBy'
  | 'setVolume'
  | 'toggleMute'
  | 'setDrawerOpen'
  | 'openDrawer'
  | 'setDrawerTab'
  | 'setAbPointA'
  | 'setAbPointB'
  | 'clearAbLoop'
>;

export const PlaybackContext = createContext<PlaybackControls | null>(null);

export function usePlaybackControls() {
  const controls = useContext(PlaybackContext);
  if (!controls) throw new Error('Missing AudioPlayerProvider');
  return controls;
}
