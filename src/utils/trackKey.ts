import type { MediaEntry } from '../types';

// Each DLsite file tree starts numbering at -1. Local file IDs are global.
export function getTrackKey(track: MediaEntry | null): string | null {
  if (!track) return null;
  return `${track.remoteWorkCode ?? 'local'}:${track.id}`;
}
