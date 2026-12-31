// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api/bridge';
import type { MediaEntry, ParsedSubtitle, WorkDetail } from '../types';
import { AudioPlayerProvider, useAudioPlayer } from './useAudioPlayer';

let root: Root;
let player: ReturnType<typeof useAudioPlayer>;
let audio: HTMLAudioElement;

function ObservePlayer() {
  const value = useAudioPlayer();
  useLayoutEffect(() => {
    player = value;
  });
  return null;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    audio = this as HTMLAudioElement;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
    async function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <AudioPlayerProvider>
        <ObservePlayer />
      </AudioPlayerProvider>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Like the Rust ziptree parser, restart negative file IDs for each purchase.
function track(code: string, id = -2): MediaEntry {
  const name = `track${-id}.mp3`;
  return {
    name,
    id,
    workId: 0,
    kind: 'audio',
    virtualPath: name,
    parentPath: '',
    remoteWorkCode: code,
    mediaUrl: `https://example.test/${code}/${name}`,
    isDir: false,
    isArchiveContainer: false,
    archivePath: null,
    innerPath: null,
    sizeBytes: 1,
    durationSec: 60,
    audioFormat: 'mp3',
    sampleRate: null,
    bitrateKbps: null,
    matchedSubtitleId: null,
    lastPosition: 0,
  };
}

async function start(...files: MediaEntry[]) {
  const work: Partial<WorkDetail> = {
    id: 0,
    workCode: files[0].remoteWorkCode,
    title: 'Work',
    cvs: [],
    files,
  };
  await act(async () => player.playTrack(work as WorkDetail, files[0], files));
}

async function finish() {
  audio.currentTime = 60;
  await act(async () => {
    audio.dispatchEvent(new Event('pause'));
    audio.dispatchEvent(new Event('ended'));
  });
}

it('changes audio sources when two purchases reuse a file ID', async () => {
  const a = track('RJ001');
  const b = track('RJ002');
  await start(a);
  expect(audio.src).toBe(a.mediaUrl);
  await start(b);
  expect(player.currentTrack).toBe(b);
  expect(audio.src).toBe(b.mediaUrl);
  expect(audio.load).toHaveBeenCalledTimes(2);
});

it('does not let late subtitles from the previous work overwrite the new track', async () => {
  let resolve!: (sub: ParsedSubtitle) => void;
  vi.spyOn(api, 'parseExternalSubtitle').mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await start({ ...track('RJ001'), mountedSubtitlePath: 'old.lrc' });
  await start(track('RJ002'));
  await act(async () =>
    resolve({
      fileId: 1,
      fileName: 'old.lrc',
      format: 'lrc',
      encoding: 'utf-8',
      cues: [],
    }),
  );
  expect(player.subtitle).toBeNull();
});

it('restarts a one-item list even though the queue index stays at zero', async () => {
  await start(track('RJ001'));
  expect(player.loopMode).toBe('list');
  await finish();
  expect(audio.currentTime).toBe(0);
  expect(audio.play).toHaveBeenCalledTimes(2);
  expect(player.isPlaying).toBe(true);
});

it('advances then wraps a multi-track list', async () => {
  const first = track('RJ001');
  const second = track('RJ001', -3);
  await start(first, second);
  await finish();
  expect(audio.src).toBe(second.mediaUrl);
  await finish();
  expect(audio.src).toBe(first.mediaUrl);
});

it('honors end-of-track sleep before looping', async () => {
  await start(track('RJ001'));
  await act(async () => player.setSleepEndOfTrack());
  await finish();
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(player.isPlaying).toBe(false);
  expect(player.sleepTimer.mode).toBe('off');
});

it('stops at the end in sequential mode', async () => {
  await start(track('RJ001'));
  await act(async () => {
    player.cycleLoopMode();
    player.cycleLoopMode();
    player.cycleLoopMode();
  });
  expect(player.loopMode).toBe('sequential');
  await finish();
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(player.isPlaying).toBe(false);
});

it('reloads a changed stream URL but not a metadata-only edit', async () => {
  const original = track('RJ001');
  await start(original);
  await act(async () =>
    player.updateWork({ ...player.work!, title: 'Renamed' }),
  );
  expect(audio.load).toHaveBeenCalledTimes(1);
  const newer = { ...original, mediaUrl: `${original.mediaUrl}?revision=2` };
  await start(newer);
  expect(audio.src).toBe(newer.mediaUrl);
  expect(audio.load).toHaveBeenCalledTimes(2);
});

it('replays when shuffle chooses the current item', async () => {
  await start(track('RJ001'), track('RJ001', -3));
  await act(async () => {
    player.cycleLoopMode();
    player.cycleLoopMode();
  });
  vi.spyOn(Math, 'random').mockReturnValue(0);
  expect(player.loopMode).toBe('shuffle');
  await finish();
  expect(player.currentIndex).toBe(0);
  expect(audio.play).toHaveBeenCalledTimes(2);
  expect(player.isPlaying).toBe(true);
});
