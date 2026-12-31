import { useMemo, useState } from 'react';
import type { MediaEntry } from '../types';

export function trackLabel(name: string, index?: number) {
  const stem = name.replace(
    /\.(?:wav|flac|m4a|mp3|ogg|opus|aac|wma|aif|aiff|alac|webm)$/i,
    '',
  );
  const match = stem.match(/^(?:track\s*)?(\d{1,3})[\s._\-、．]+(.+)$/i);
  return match && index !== undefined && Number(match[1]) === index + 1
    ? match[2]
    : stem;
}

// Never group by duration or basename alone. Keep each original folder selectable.
export function audioVersions(files: MediaEntry[]) {
  const versions = new Map<string, MediaEntry[]>();
  for (const file of files) {
    if (file.kind !== 'audio' || file.isDir) continue;
    const extension = file.name.includes('.')
      ? file.name.split('.').pop()
      : undefined;
    const format = (
      file.audioFormat?.trim() ||
      extension ||
      '音频'
    ).toUpperCase();
    const key = JSON.stringify([file.parentPath || '', format]);
    if (!versions.has(key)) versions.set(key, []);
    versions.get(key)!.push(file);
  }
  const preference = ['WAV', 'FLAC', 'MP3'];
  const priority = (format: string) =>
    preference.includes(format) ? preference.indexOf(format) : 3;
  return Array.from(versions, ([key, tracks]) => {
    const [path, format] = JSON.parse(key) as [string, string];
    const label =
      path && path.toUpperCase() !== format ? format + ' · ' + path : format;
    return { key, path, format, label, tracks };
  }).sort((a, b) => priority(a.format) - priority(b.format));
}

export function preferredVersion(
  versions: ReturnType<typeof audioVersions>,
  trackId?: number | null,
) {
  return (
    versions.find((v) => v.tracks.some((t) => t.id === trackId)) ?? versions[0]
  );
}

export function useAlbum(files: MediaEntry[], lastId?: number | null) {
  const versions = useMemo(() => audioVersions(files), [files]);
  const [chosen, choose] = useState('');
  const current =
    versions.find((v) => v.key === chosen) ??
    preferredVersion(versions, lastId);
  const tracks = current?.tracks ?? [];
  return {
    versions,
    current,
    choose,
    tracks,
    resume: tracks.find((t) => t.id === lastId) ?? tracks[0],
  };
}
