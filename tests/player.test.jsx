import { usePlaybackControls } from '../src/hooks/playback';
import { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { deferred } from './deferred';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import {
  AudioPlayerProvider,
  useAudioPlayer,
} from '../src/hooks/useAudioPlayer';
import { api } from '../src/api/bridge';
import { PlaybackDock } from '../src/components/PlaybackDock';
import { LyricsDrawer } from '../src/components/LyricsDrawer';
import { ContextMenuProvider } from '../src/components/ContextMenu';

it('does not render library subscribers on every playback tick', async () => {
  const renderControls = vi.fn();
  function LibraryProbe() {
    const controls = usePlaybackControls();
    renderControls(controls.currentTrack?.id);
    return null;
  }
  await act(async () =>
    root.render(
      <AudioPlayerProvider>
        <Probe />
        <LibraryProbe />
      </AudioPlayerProvider>,
    ),
  );
  await play(2, 'm2');
  expect(renderControls).toHaveBeenLastCalledWith(2);
  renderControls.mockClear();
  for (const position of [10, 11, 12]) {
    await act(async () => {
      audio.currentTime = position;
      audio.dispatchEvent(new Event('timeupdate'));
    });
    expect(player.currentTime).toBe(position);
  }
  expect(renderControls).not.toHaveBeenCalled();
});
it.each([1, 4])(
  'finishes one shuffled pass without repeats for a queue of %i',
  async (count) => {
    const tracks = Array.from({ length: count }, (_, id) => ({
      id,
      name: 'track-' + id,
      mediaUrl: 'm' + id,
    }));
    await act(async () =>
      player.playTrack({ id: 1, files: tracks, cvs: [] }, tracks[0], tracks),
    );
    await act(async () => {
      player.toggleShuffle();
      player.cycleLoopMode();
      player.cycleLoopMode();
    });
    expect(player.loopMode).toBe('sequential');
    const visited = new Set();
    for (let i = 0; i < count; i++) {
      visited.add(player.currentIndex);
      await act(async () => {
        audio.pause();
        audio.dispatchEvent(new Event('ended'));
      });
    }
    expect(visited.size).toBe(count);
    expect(audio.paused).toBe(true);
    expect(audio.play).toHaveBeenCalledTimes(count);
  },
);
vi.mock('../src/api/bridge', () => ({
  isTauriRuntime: () => false,
  api: { saveMediaProgress: vi.fn(async () => {}), getSubtitleCues: vi.fn() },
}));

let audio, player, root, container;
class TestAudio extends EventTarget {
  currentTime = 0;
  paused = true;
  duration = 300;
  constructor() {
    super();
    audio = this;
  }
  load() {
    this.currentTime = 0;
  }
  play = vi.fn(async () => {
    this.paused = false;
    await Promise.resolve();
    this.dispatchEvent(new Event('loadedmetadata'));
    this.dispatchEvent(new Event('play'));
  });
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
}

function Probe() {
  const value = useAudioPlayer();
  useLayoutEffect(() => {
    player = value;
  });
  return null;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Audio', TestAudio);
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () =>
    root.render(
      <AudioPlayerProvider>
        <Probe />
      </AudioPlayerProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function play(id, mediaUrl, position = 0, matchedSubtitleId = null) {
  const track = { id, mediaUrl, matchedSubtitleId, name: mediaUrl };
  return act(async () =>
    player.playTrack(
      { id: id < 0 ? 0 : 1, files: [track], title: mediaUrl, cvs: [] },
      track,
      [track],
      position,
    ),
  );
}

it('keeps both complete title lines available from the dock button', async () => {
  const onOpen = vi.fn();
  await act(async () =>
    root.render(
      <AudioPlayerProvider>
        <Probe />
        <PlaybackDock onOpen={onOpen} />
      </AudioPlayerProvider>,
    ),
  );
  const title = '雨の日の午後と静かな夜'.repeat(8);
  const file = { id: 4, mediaUrl: 'audio', name: '01 雨音.wav' };
  const work = { id: 1, title, cvs: ['水瀬'], files: [file] };
  await act(async () => player.playTrack(work, file, [file]));
  const button = container.querySelector('.dock-text');
  expect(button.title).toBe('雨音\n水瀬 · ' + title);
  await act(async () => button.click());
  expect(onOpen).toHaveBeenCalledWith(work);
});

it('places audio quality between the timestamps without an empty status row', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  await act(async () =>
    root.render(
      <AudioPlayerProvider>
        <Probe />
        <ContextMenuProvider>
          <LyricsDrawer />
        </ContextMenuProvider>
      </AudioPlayerProvider>,
    ),
  );
  const track = {
    id: 1,
    name: 'a.wav',
    mediaUrl: 'a',
    audioFormat: 'WAV',
    sampleRate: 44100,
    bitrateKbps: 1411,
  };
  const other = { id: 2, name: 'b', mediaUrl: 'b', archivePath: 'example.zip' };
  const tracks = [track, other];
  await act(async () => {
    player.playTrack(
      { id: 1, title: 'A', cvs: [], files: tracks },
      track,
      tracks,
    );
    player.openDrawer('none');
  });
  const find = (selector) => container.querySelector(selector);
  const quality = find('.np-time-row .np-audio-quality');
  expect(quality.textContent).toBe('WAV · 44.1 kHz · 1411 kbps');
  expect(quality.nextElementSibling).toBe(find('.np-time-remaining-btn'));
  expect(find('.np-bottom-left')).toBeNull();
  await act(async () => quality.click());
  expect(find('.np-submenu-panel')).toBeTruthy();
  await act(async () => player.playNext());
  expect(find('.np-audio-quality')).toBeNull();
  expect(find('.np-status-chips').textContent).toContain('直读');
});

it('01 separates cloud tracks with identical per-work IDs', async () => {
  await play(-1, 'cloud-A');
  await play(-1, 'cloud-B');
  expect(audio.src).toBe('cloud-B');
  expect(player.currentTrack.mediaUrl).toBe(audio.src);
  expect(audio.play).toHaveBeenCalledTimes(2);
});

it('04 rejects stale subtitles after changing track or explicitly clearing them', async () => {
  const old = deferred();
  const next = deferred();
  api.getSubtitleCues
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(next.promise);
  await play(1, 'C', 0, 11);
  await play(2, 'D', 0, 12);
  await act(async () => next.resolve({ name: 'D', cues: [] }));
  await act(async () => old.resolve({ name: 'C', cues: [] }));
  expect(player.subtitle.name).toBe('D');
  const manual = deferred();
  api.getSubtitleCues.mockReturnValueOnce(manual.promise);
  await act(async () => {
    const loading = player.selectSubtitleFile(13);
    await player.selectSubtitleFile(null);
    manual.resolve({ name: 'ignored', cues: [] });
    await loading;
  });
  expect(player.subtitle).toBeNull();
});

it('05 saves actual resume position after loadedmetadata, including same-track replay', async () => {
  await play(1, 'C', 125);
  expect(audio.currentTime).toBe(125);
  expect(api.saveMediaProgress).toHaveBeenCalledWith(1, 1, 125, true);
  await play(1, 'C', 45);
  expect(audio.currentTime).toBe(45);
});

it('01/05 ignores an earlier play promise resolving after a track switch', async () => {
  const pending = deferred();
  audio.play.mockReturnValueOnce(pending.promise);
  await play(1, 'old', 25);
  await play(2, 'next', 40);
  await act(async () => pending.resolve());
  expect(api.saveMediaProgress.mock.calls).toEqual([[1, 2, 40, true]]);
});

it('14 repeats the sole track in list and shuffle, honors end-of-track sleep', async () => {
  await play(1, 'C');
  const finish = () =>
    act(async () => {
      audio.currentTime = 300;
      audio.pause();
      audio.dispatchEvent(new Event('ended'));
    });
  await finish();
  expect(audio.currentTime).toBe(0);
  expect(audio.paused).toBe(false);
  await act(async () => player.toggleShuffle());
  expect(player.shuffle).toBe(true);
  expect(player.loopMode).toBe('list');
  await act(async () => player.cycleLoopMode());
  expect(player.loopMode).toBe('single');
  expect(player.shuffle).toBe(true);
  await act(async () => {
    player.cycleLoopMode();
    player.cycleLoopMode();
  });
  expect(player.loopMode).toBe('list');
  await finish();
  expect(audio.play).toHaveBeenCalledTimes(3);
  await act(async () => player.setSleepEndOfTrack());
  await finish();
  expect(audio.paused).toBe(true);
});

it.each([false, true])(
  '15 restores gain after cancel and expiry (Web Audio %s)',
  async (webAudio) => {
    vi.useFakeTimers();
    const node = { gain: { value: 1 }, pan: { value: 0 }, connect() {} };
    if (webAudio)
      vi.stubGlobal(
        'AudioContext',
        class {
          createMediaElementSource() {
            return node;
          }
          createStereoPanner() {
            return node;
          }
          createGain() {
            return node;
          }
        },
      );
    await play(1, 'C');
    const volume = () => (webAudio ? node.gain.value : audio.volume);
    await act(async () => player.setSleepMinutes(1));
    await act(async () => vi.advanceTimersByTime(59000));
    expect(volume()).toBeCloseTo(0.176);
    await act(async () => player.clearSleepTimer());
    expect(volume()).toBeCloseTo(0.88);
    expect(audio.paused).toBe(false);
    await act(async () => player.setSleepMinutes(1));
    await act(async () => vi.advanceTimersByTime(60000));
    expect(audio.paused).toBe(true);
    expect(volume()).toBeCloseTo(0.88);
  },
);
