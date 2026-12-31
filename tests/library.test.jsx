import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { deferred } from './deferred';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { api, listenTauriEvent } from '../src/api/bridge';

it('keeps Tab in the settings dialog and returns focus to its opener on Escape', async () => {
  vi.useFakeTimers();
  await render();
  const opener = find('#settings');
  opener.focus();
  await click(opener);
  const first = find('.settings-search-input');
  const last = find('.settings-footer-actions button:last-child');
  const key = (key, shiftKey = false) =>
    act(async () => {
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  expect(document.activeElement).toBe(first);
  await key('Tab', true);
  expect(document.activeElement).toBe(last);
  await key('Tab');
  expect(document.activeElement).toBe(first);
  await key('Escape');
  await act(async () => vi.advanceTimersByTime(400));
  expect(document.activeElement).toBe(opener);
});

it('rejects mismatched cloud audio and uses the local file for downloaded purchases', async () => {
  const local = { ...work(2), localWorkId: 77 };
  const file = { id: 4, name: '01.wav', virtualPath: '01.wav', kind: 'audio' };
  api.dlsiteListPurchases.mockResolvedValue({
    items: [work(1), local],
    total: 2,
  });
  api.dlsiteGetPlayFiles.mockResolvedValue({
    workCode: 'RJ2',
    playable: true,
    files: [file],
  });
  api.getWorkDetail.mockResolvedValue({ ...work(77), files: [file] });
  await render();
  await nav('dlsitePurchases');
  await click(find('[data-work-code="RJ1"] .card-quick-action'));
  expect(playTrack).not.toHaveBeenCalled();
  await click(find('[data-work-code="RJ2"] .card-quick-action'));
  expect(api.getWorkDetail).toHaveBeenCalledWith(77);
  expect(playTrack).toHaveBeenCalledTimes(1);
  expect(api.dlsiteGetPlayFiles).toHaveBeenCalledTimes(1);
});
const { playTrack } = vi.hoisted(() => ({ playTrack: vi.fn() }));
vi.mock('../src/api/bridge', () => ({
  isTauriRuntime: () => false,
  listenTauriEvent: vi.fn(),
  api: {
    getSettings: async () => ({
      theme: 'light',
      proxyUrl: '',
      downloadDir: '',
    }),
    saveSettings: async (payload) => payload,
    getMetadataFetchProgress: async () => ({ running: false }),
    dlsiteAccountStatus: async () => ({ loggedIn: true, purchaseCount: 1001 }),
    dlsiteListDownloads: async () => [],
    listLibraryRoots: async () => [],
    listCollections: async () => [],
    listCvs: async () => [],
    listTags: async () => [],
    listCircles: async () => [],
    getLibraryStats: async () => ({}),
    updateTaskbarPlayback: async () => {},
    favoriteKeys: async () => [],
    setFavorites: vi.fn(),
    listWorks: vi.fn(),
    getWorkDetail: vi.fn(),
    deleteWork: vi.fn(),
    dlsiteListPurchases: vi.fn(),
    dlsiteGetPlayFiles: vi.fn(),
  },
}));
vi.mock('../src/components/Sidebar', () => ({
  Sidebar: ({ onNavigate, onOpenSettings }) => (
    <>
      <button id="settings" onClick={onOpenSettings}>
        设置
      </button>
      {['home', 'all', 'recent', 'favorites', 'dlsitePurchases', 'search'].map(
        (type) => (
          <button key={type} id={type} onClick={() => onNavigate({ type })}>
            {type}
          </button>
        ),
      )}
    </>
  ),
}));
vi.mock('../src/components/HomeView', () => ({
  HomeView: () => <div id="landing" />,
}));
vi.mock('../src/components/WindowControls', () => ({
  WindowControls: () => null,
}));
vi.mock('../src/components/LyricsDrawer', () => ({ LyricsDrawer: () => null }));
vi.mock('../src/components/AudioPlayerBar', () => ({
  AudioPlayerBar: () => null,
}));
vi.mock('../src/components/ComicReaderModal', () => ({
  ComicReaderModal: ({ session, onClose }) => (
    <button id="reader" onClick={onClose}>
      {session.startIndex}
    </button>
  ),
}));
vi.mock('../src/hooks/playback', () => ({
  usePlaybackControls: () => ({ playTrack }),
}));
vi.mock('../src/hooks/useAudioPlayer', () => ({
  AudioPlayerProvider: ({ children }) => children,
  useAudioPlayer: () => ({
    playTrack,
    abLoop: { a: null, b: null },
    loopMode: 'list',
    volume: 1,
    duration: 0,
    currentTime: 0,
  }),
}));

it('keeps likes separate from ratings across local and cloud cards', async () => {
  await render();
  await nav('all');
  await click(find('.work-card .like-btn'));
  expect(api.setFavorites).toHaveBeenCalledWith(['RJ1'], true);
  expect(find('.work-card .like-btn').getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(api.getWorkDetail).not.toHaveBeenCalled();
  await nav('dlsitePurchases');
  expect(find('.work-card .like-btn').getAttribute('aria-pressed')).toBe(
    'true',
  );
  await click(find('.work-card .like-btn'));
  expect(api.setFavorites).toHaveBeenLastCalledWith(['RJ1'], false);
  await nav('favorites');
  expect(queries().at(-1).onlyFavorites).toBe(true);
  expect(queries().at(-1).minRating || 0).toBe(0);
});

it('applies a batch to the current page and clears selection on navigation', async () => {
  await render();
  await nav('all');
  await click(find('[aria-label="批量选择"]'));
  await click(button('本页全选'));
  await click(find('.selection button:nth-of-type(2)'));
  expect(api.setFavorites).toHaveBeenCalledWith(['RJ1', 'RJ2'], true);
  await click(find('[aria-label="批量选择"]'));
  await click(button('Title-1'));
  await click(button('下一页'));
  expect(find('.selection')).toBeNull();
  expect(api.getWorkDetail).not.toHaveBeenCalled();
});

it('resumes the matching folder and format and switches versions without duplicate tracks', async () => {
  const audio = (id, parentPath, name) => ({
    id,
    parentPath,
    name,
    virtualPath: parentPath + '/' + name,
    kind: 'audio',
  });
  const files = [
    audio(1, 'main', '01 A.mp3'),
    audio(2, 'main', '01 A.wav'),
    audio(3, 'other', '01 A.mp3'),
    audio(4, 'main', '02 B.mp3'),
  ];
  const album = {
    ...work(1),
    files,
    lastTrackId: 4,
    lastPositionSec: 42,
    lastTrackDurationSec: 120,
    totalDurationSec: 800,
  };
  await render();
  api.listWorks.mockResolvedValue({ items: [album], total: 1 });
  api.getWorkDetail.mockResolvedValue(album);
  await nav('all');
  expect(find('.cover-progress').value).toBeCloseTo(35);
  await click(find('.card-quick-action'));
  expect(playTrack).toHaveBeenCalledWith(
    album,
    files[3],
    [files[0], files[3]],
    42,
  );
  await click(button('Title-1'));
  const versions = find('[aria-label="音频版本"]');
  expect(versions.options).toHaveLength(3);
  expect(find('.track-main strong').textContent).toBe('A');
  await act(async () => {
    versions.selectedIndex = 0;
    versions.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(find('#btn-detail-primary-action'));
  expect(playTrack).toHaveBeenLastCalledWith(
    album,
    files[1],
    [files[1]],
    undefined,
  );
});

it.each([true, false])(
  'previews appearance, then commits only on save (%s)',
  async (save) => {
    vi.useFakeTimers();
    const key = 'mirukiku.appearance';
    const storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
    });
    await render();
    await click(find('#settings'));
    await click(button('外观'));
    await click(button('悬浮胶囊'));
    await click(button('大封面'));
    expect(find('.app-shell.has-capsule').dataset.density).toBe('large');
    expect(storage.has(key)).toBe(false);
    await click(button(save ? '保存设置' : '取消'));
    await act(async () => vi.advanceTimersByTime(400));
    expect(find('.settings-footer-actions')).toBeNull();
    expect(find('.app-shell').dataset.density).toBe(
      save ? 'large' : 'standard',
    );
    expect(!!find('.playback-dock')).toBe(!save);
    expect(storage.has(key)).toBe(save);
    if (save)
      expect(JSON.parse(storage.get(key))).toMatchObject({
        dock: 'capsule',
        density: 'large',
      });
  },
);
let root, container;
const find = (selector) => container.querySelector(selector);
const button = (text) =>
  [...container.querySelectorAll('button')].find((b) =>
    b.textContent.includes(text),
  );
const click = (element) => act(async () => element.click());
const nav = (type) => click(find('#' + type));
const work = (id, workType = 'audio') => ({
  id,
  title: 'Title-' + id,
  workType,
  workCode: 'RJ' + id,
  cvs: [],
  tags: [],
  illustrators: [],
  scenarios: [],
  files: [],
  sampleImages: [],
  collections: [],
  notes: '',
});
const list = async ({ offset, limit }) => ({
  items: limit === 1 ? [] : offset ? [work(offset + 1)] : [work(1), work(2)],
  total: limit === 1 ? 0 : limit + 1,
});
const render = (element = <App />) => act(async () => root.render(element));
const queries = () =>
  api.listWorks.mock.calls.map(([q]) => q).filter((q) => q.limit !== 1);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  listenTauriEvent.mockResolvedValue(() => {});
  api.listWorks.mockImplementation(list);
  api.dlsiteListPurchases.mockImplementation(list);
  api.getWorkDetail.mockImplementation(async (id) => work(id));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('02 keeps only the current cloud work tree when requests resolve in reverse order', async () => {
  const a = deferred();
  const b = deferred();
  api.dlsiteGetPlayFiles
    .mockReturnValueOnce(a.promise)
    .mockReturnValueOnce(b.promise);
  const tree = (code) => ({
    workCode: code,
    playable: true,
    files: [
      {
        id: -1,
        virtualPath: code,
        name: code,
        kind: 'audio',
        remoteWorkCode: code,
      },
    ],
  });
  await render();
  await nav('dlsitePurchases');
  await click(button('Title-1'));
  await click(button('返回已购列表'));
  await click(button('Title-2'));
  await act(async () => b.resolve(tree('RJ2')));
  await act(async () => a.resolve(tree('RJ1')));
  await click(button('云端在线播放'));
  const [detail, track] = playTrack.mock.calls[0];
  expect(detail.workCode).toBe('RJ2');
  expect(track.remoteWorkCode).toBe(detail.workCode);
});

it('03 ignores a stale local detail after a second selection and after leaving', async () => {
  const a = deferred();
  const b = deferred();
  const c = deferred();
  api.getWorkDetail
    .mockReturnValueOnce(a.promise)
    .mockReturnValueOnce(b.promise)
    .mockReturnValueOnce(c.promise);
  await render();
  await nav('all');
  await click(button('Title-1'));
  await click(button('Title-2'));
  await act(async () => b.resolve(work(2)));
  await act(async () => a.resolve(work(1)));
  expect(find('.detail-wrap').textContent).toContain('Title-2');
  await nav('all');
  await click(button('Title-1'));
  await nav('home');
  await act(async () => c.resolve(work(1)));
  expect(find('#landing')).toBeTruthy();
});

it.each([
  ['all', 301],
  ['dlsitePurchases', 1001],
])('07 pages %s beyond its original limit', async (type, last) => {
  await render();
  await nav(type);
  await click(button('下一页'));
  expect(button('Title-' + last)).toBeTruthy();
  expect(button('下一页').disabled).toBe(true);
  await click(button('上一页'));
  expect(button('Title-1')).toBeTruthy();
});

it('07 search displays the total and allows reaching item 121', async () => {
  vi.useFakeTimers();
  await render();
  await nav('search');
  await click(button('音声 / ASMR'));
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.textContent).toContain('匹配作品 (121)');
  await click(button('下一页'));
  await act(async () => vi.advanceTimersByTime(200));
  expect(button('Title-121')).toBeTruthy();
  await click(button('Title-121'));
  await click(find('#btn-detail-back'));
  await act(async () => vi.advanceTimersByTime(200));
  expect(queries().at(-1)).toMatchObject({ workType: 'audio', offset: 120 });
  expect(button('Title-121')).toBe(document.activeElement);
});

it('08 shows retry instead of old results on failure, 18 requests each list once', async () => {
  await render();
  await nav('all');
  expect(queries()).toHaveLength(1);
  api.listWorks.mockRejectedValueOnce(new Error('offline'));
  await nav('favorites');
  expect(queries()).toHaveLength(2);
  expect(find('.work-card')).toBeNull();
  await click(button('重试'));
  expect(button('Title-1')).toBeTruthy();
  expect(queries()).toHaveLength(3);
});

it.each(['recent', 'favorites'])(
  '09 respects explicit sort order for %s',
  async (type) => {
    await render();
    await nav(type);
    await click(find('#btn-topbar-filters'));
    const select = find('select[aria-label="排序方式"]');
    await act(async () => {
      select.value = 'title';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(button('降序'));
    expect(queries().at(-1)).toMatchObject({ sortBy: 'title', sortDir: 'asc' });
  },
);

it('10 opens game details with audio present, 19 never refetches the deleted ID', async () => {
  const game = {
    ...work(5, 'game'),
    files: [{ id: 15, kind: 'audio', name: 'bgm', virtualPath: 'bgm' }],
  };
  await render();
  api.listWorks.mockResolvedValueOnce({ items: [game], total: 1 });
  api.getWorkDetail.mockResolvedValue(game);
  await nav('all');
  await click(find('.card-quick-action'));
  expect(playTrack).not.toHaveBeenCalled();
  expect(find('.detail-wrap')).toBeTruthy();
  vi.stubGlobal(
    'confirm',
    vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true),
  );
  await click(find('[title^="从媒体库移除记录"]'));
  expect(api.deleteWork).not.toHaveBeenCalled();
  await click(find('[title^="从媒体库移除记录"]'));
  expect(api.deleteWork).toHaveBeenCalledWith(5);
  expect(api.getWorkDetail).toHaveBeenCalledTimes(1);
  expect(find('.detail-wrap')).toBeNull();
});

it('11 opens the last image from the card and primary detail action', async () => {
  const comic = {
    ...work(7, 'comic'),
    lastTrackId: 22,
    files: [21, 22].map((id) => ({
      id,
      kind: 'image',
      virtualPath: String(id),
      name: String(id),
    })),
  };
  await render();
  api.listWorks.mockResolvedValue({ items: [comic], total: 1 });
  api.getWorkDetail.mockResolvedValue(comic);
  await nav('all');
  await click(find('.card-quick-action'));
  expect(find('#reader').textContent).toBe('1');
  await click(find('#reader'));
  expect(find('#reader')).toBeNull();
  await click(find('.card-detail-link'));
  await click(find('#btn-detail-primary-action'));
  expect(find('#reader').textContent).toBe('1');
});

it('07 resets the offset on filter changes and keeps a stable random order across pages', async () => {
  await render();
  await nav('all');
  await click(find('#btn-topbar-filters'));
  await click(button('随机漫步'));
  const first = queries().at(-1);
  expect(first).toMatchObject({ sortBy: 'random', offset: 0 });
  expect(first.randomSeed).toBeGreaterThan(0);
  await click(button('下一页'));
  expect(queries().at(-1)).toMatchObject({
    randomSeed: first.randomSeed,
    offset: 300,
  });
  await click(button('压缩包直读'));
  expect(queries().at(-1)).toMatchObject({ isArchive: true, offset: 0 });
});

it('08 ignores a failed earlier list request after navigation', async () => {
  const pending = deferred();
  await render();
  api.listWorks.mockReturnValueOnce(pending.promise);
  await nav('all');
  await nav('favorites');
  await act(async () => pending.reject(new Error('late')));
  expect(button('Title-1')).toBeTruthy();
  expect(button('重试')).toBeUndefined();
});

it('16 disposes subscriptions even if registration completes after cleanup', async () => {
  const pending = [];
  listenTauriEvent.mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  await render();
  await nav('all');
  await render(null);
  const off = vi.fn();
  await act(async () => pending.forEach((resolve) => resolve(off)));
  expect(pending.length).toBeGreaterThanOrEqual(4);
  expect(off).toHaveBeenCalledTimes(pending.length);
});

it.each(['grid', 'list'])(
  '17 exposes a native %s detail button and leaves space to the browser',
  async (view) => {
    await render();
    await nav('all');
    if (view === 'list') await click(find('[aria-label="紧凑列表视图"]'));
    const detail = find('button.card-detail-link');
    detail.focus();
    expect(document.activeElement).toBe(detail);
    const event = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => detail.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(queries()).toHaveLength(1);
    await click(detail);
    expect(api.getWorkDetail).toHaveBeenCalledWith(1);
  },
);
