// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useLibraryFilters } from './useLibraryFilters';
import { WorkspaceHeader } from './WorkspaceHeader';

const nav = { type: 'all' } as const;
function HeaderHarness() {
  const controls = useLibraryFilters(nav);
  return (
    <>
      <WorkspaceHeader
        nav={nav}
        selectedWork={null}
        sidebarCollapsed={false}
        onExpandSidebar={() => {}}
        sectionHeading="全部作品"
        headingCount={3}
        activeSearchValue={controls.search}
        onSearchChange={controls.setSearch}
        controls={controls}
        refreshWorks={async () => {}}
      />
      <output>{JSON.stringify(controls.workQuery)}</output>
    </>
  );
}

it('updates the query and chips together and preserves view mode when filters are cleared', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const query = () =>
    JSON.parse(container.querySelector('output')!.textContent!);
  const click = (selector: string) =>
    act(async () => {
      container.querySelector<HTMLButtonElement>(selector)!.click();
    });
  try {
    await act(async () => root.render(<HeaderHarness />));
    await click('#btn-topbar-filters');
    const source = container.querySelector<HTMLSelectElement>(
      'select[aria-label="作品来源"]',
    )!;
    await act(async () => {
      source.value = 'cloud_only';
      source.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(query().sourceType).toBe('cloud_only');
    expect(
      container.querySelector('.active-filters-strip')?.textContent,
    ).toContain('DLsite 云端');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('.filter-popover')).toBeNull();
    await click('[aria-label="紧凑列表视图"]');
    await click('[aria-label="移除来源筛选"]');
    expect(query().sourceType).toBeUndefined();
    expect(container.querySelector('.active-filters-strip')).toBeNull();
    expect(
      container
        .querySelector('[aria-label="紧凑列表视图"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
