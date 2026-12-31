import { StrictMode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ComicReaderModal } from '../src/components/ComicReaderModal';
import { imageResumeIndex } from '../src/utils/format';
import { api } from '../src/api/bridge';

vi.mock('../src/api/bridge', () => ({
  api: { saveMediaProgress: vi.fn(async () => {}) },
}));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 9,
      getPage: () => new Promise(() => {}),
      cleanup() {},
    }),
    destroy() {},
  }),
}));

let root, container;
const find = (selector) => container.querySelector(selector);
const button = (text) =>
  [...container.querySelectorAll('button')].find((b) =>
    b.textContent.includes(text),
  );
const click = (element) => act(async () => element.click());
const images = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  mediaUrl: 'image-' + i,
  name: 'Page ' + (i + 1),
}));
const open = (options = {}) => {
  const session = {
    mode: 'images',
    work: { id: 42 },
    images,
    startIndex: 0,
    ...options,
  };
  return act(async () =>
    root.render(
      <StrictMode>
        <ComicReaderModal session={session} onClose={() => {}} />
      </StrictMode>,
    ),
  );
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('11 restores the actual image after reordering, 21 counts once per reader', async () => {
  const reordered = images.toReversed();
  const startIndex = imageResumeIndex(reordered, 2);
  await open({ images: reordered, startIndex });
  expect(find('.reader-page-img').alt).toBe('Page 2');
  await click(button('上一页'));
  await click(button('下一页'));
  const calls = api.saveMediaProgress.mock.calls;
  expect(calls.filter((args) => args[3])).toEqual([[42, 2, 5, true]]);
  expect(calls.at(-1)).toEqual([42, 2, 5, false]);
});

it('12 keeps strip scrolling, selected thumbnails and saved progress in sync', async () => {
  await open();
  await click(button('长图条漫'));
  await click(button('缩略图'));
  const stage = find('.reader-stage');
  Object.defineProperties(stage, {
    clientHeight: { value: 400 },
    scrollHeight: { value: 3600 },
  });
  [...stage.children].forEach((img, i) =>
    Object.defineProperty(img, 'offsetTop', { value: 16 + 600 * i }),
  );
  await click(container.querySelectorAll('.reader-thumb-btn')[2]);
  expect(stage.scrollTop).toBe(1200);
  await act(async () => {
    stage.scrollTop = 2400;
    stage.dispatchEvent(new Event('scroll'));
  });
  expect(find('.reader-thumb-btn.active img').alt).toBe('Page 5');
  expect(api.saveMediaProgress).toHaveBeenLastCalledWith(42, 5, 5, false);
});

it.each([
  ['RTL', 5, true],
  ['LTR', 6, true],
  ['LTR', 5, false],
  ['RTL', 6, false],
])(
  '13 visits each page once in %s with %i pages and cover offset %s',
  async (mode, count, cover) => {
    await open({ images: images.slice(0, count) });
    await click(button('双页 ' + mode));
    if (!cover) await click(find('[title="封面单独一页以对齐对开页"]'));
    const seen = [];
    for (let i = 0; i < count; i++) {
      seen.push(
        ...[...container.querySelectorAll('.reader-page-img')].map(
          (img) => img.alt,
        ),
      );
      if (button('下一页').disabled) break;
      await click(button('下一页'));
    }
    expect(seen).toEqual(images.slice(0, count).map((img) => img.name));
    expect(button('下一页').disabled).toBe(true);
    await click(button('上一页'));
    expect(button('下一页').disabled).toBe(false);
  },
);

it('21 counts a resumed PDF exactly once', async () => {
  await open({
    mode: 'pdf',
    pdfEntry: { id: 100, mediaUrl: 'pdf', lastPosition: 4 },
  });
  await act(async () => vi.dynamicImportSettled());
  expect(button('上一页').disabled).toBe(false);
  await click(button('上一页'));
  await click(button('下一页'));
  expect(api.saveMediaProgress.mock.calls.filter((args) => args[3])).toEqual([
    [42, 100, 4, true],
  ]);
});
