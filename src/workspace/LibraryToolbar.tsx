import {
  Archive,
  Captions,
  LayoutGrid,
  List,
  Shuffle,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { WorkQuery } from '../types';
import type { LibraryFilters } from './libraryQuery';
import type { LibraryControls } from './useLibraryFilters';

interface ToolbarProps {
  controls: LibraryControls;
  refreshWorks: () => Promise<void>;
}

export function LibraryToolbar({ controls, refreshWorks }: ToolbarProps) {
  const {
    filters,
    patchFilters,
    clearFilters,
    viewMode,
    setViewMode,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
  } = controls;
  const {
    onlySubtitled,
    onlyArchive,
    minRating,
    statusFilter,
    ageFilter,
    sourceFilter,
  } = filters;
  const activeFilterCount = controls.activeKeys.length;
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  // Close filter popover on Escape
  useEffect(() => {
    if (!filterMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filterMenuOpen]);

  return (
    <>
      <div className="popover-wrap">
        <button
          id="btn-topbar-filters"
          type="button"
          className={`btn ${
            activeFilterCount > 0 || filterMenuOpen ? 'chip active' : ''
          }`}
          title="筛选与排序"
          onClick={() => setFilterMenuOpen((v) => !v)}
        >
          <SlidersHorizontal size={14} />
          筛选排序
          {activeFilterCount > 0 && (
            <span className="toolbar-filter-dot">{activeFilterCount}</span>
          )}
        </button>

        {filterMenuOpen && (
          <div className="popover-menu filter-popover">
            <div className="filter-popover-row">
              <span className="filter-popover-label">排序方式</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <select
                  aria-label="排序方式"
                  className="select-control"
                  style={{ flex: 1 }}
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as WorkQuery['sortBy'])
                  }
                >
                  <option value="created_at">入库时间</option>
                  <option value="release_date">发售日期</option>
                  <option value="last_played_at">最近播放</option>
                  <option value="user_rating">个人评分</option>
                  <option value="dlsite_rating">DLsite 评分</option>
                  <option value="work_code">作品号 (RJ/BJ/VJ)</option>
                  <option value="title">标题名称</option>
                  <option value="random">随机顺序</option>
                </select>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
                  }
                >
                  {sortDir === 'desc' ? '降序' : '升序'}
                </button>
              </div>
            </div>

            <div className="filter-popover-row">
              <span className="filter-popover-label">快捷标签</span>
              <div
                style={{
                  display: 'flex',
                  gap: '6px',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  className={`chip ${onlySubtitled ? 'active' : ''}`}
                  onClick={() =>
                    patchFilters({ onlySubtitled: !onlySubtitled })
                  }
                >
                  <Captions size={12} />
                  含字幕
                </button>
                <button
                  type="button"
                  className={`chip ${onlyArchive ? 'active' : ''}`}
                  onClick={() => patchFilters({ onlyArchive: !onlyArchive })}
                >
                  <Archive size={12} />
                  压缩包直读
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    if (sortBy === 'random') void refreshWorks();
                    else setSortBy('random');
                  }}
                >
                  <Shuffle size={12} />
                  随机漫步
                </button>
              </div>
            </div>

            <div className="filter-popover-row">
              <span className="filter-popover-label">进度状态</span>
              <select
                aria-label="进度状态"
                className="select-control"
                value={statusFilter}
                onChange={(e) => patchFilters({ statusFilter: e.target.value })}
              >
                <option value="all">全部</option>
                <option value="unplayed">未开始</option>
                <option value="in_progress">进行中</option>
                <option value="completed">已完成</option>
                <option value="on_hold">搁置中</option>
                <option value="wishlist">想听 / 收藏</option>
              </select>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px',
              }}
            >
              <div className="filter-popover-row">
                <span className="filter-popover-label">最低评分</span>
                <select
                  aria-label="最低评分"
                  className="select-control"
                  value={minRating}
                  onChange={(e) =>
                    patchFilters({ minRating: Number(e.target.value) })
                  }
                >
                  <option value={0}>全部</option>
                  <option value={5}>5 星 (喜爱)</option>
                  <option value={4}>4 星+</option>
                  <option value={3}>3 星+</option>
                </select>
              </div>
              <div className="filter-popover-row">
                <span className="filter-popover-label">年龄分级</span>
                <select
                  aria-label="年龄分级"
                  className="select-control"
                  value={ageFilter}
                  onChange={(e) => patchFilters({ ageFilter: e.target.value })}
                >
                  <option value="all_ages_filter">全部</option>
                  <option value="all">全年龄</option>
                  <option value="r15">R-15</option>
                  <option value="r18">R-18</option>
                </select>
              </div>
            </div>

            <div className="filter-popover-row">
              <span className="filter-popover-label">作品来源</span>
              <select
                aria-label="作品来源"
                className="select-control"
                value={sourceFilter}
                onChange={(e) => patchFilters({ sourceFilter: e.target.value })}
              >
                <option value="all">全部（本地 + 云端）</option>
                <option value="local_only">仅本地作品</option>
                <option value="cloud_only">仅 DLsite 云端</option>
                <option value="dlsite">仅 DLsite 编号作品</option>
                <option value="local">仅纯本地无编号作品</option>
              </select>
            </div>

            {activeFilterCount > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={clearFilters}
              >
                清除全部筛选
              </button>
            )}
          </div>
        )}
      </div>

      <div className="segmented-control" role="group" aria-label="视图模式">
        <button
          type="button"
          className={`segment-btn icon-only ${
            viewMode === 'grid' ? 'active' : ''
          }`}
          title="海报网格视图"
          aria-label="海报网格视图"
          aria-pressed={viewMode === 'grid'}
          onClick={() => setViewMode('grid')}
        >
          <LayoutGrid size={14} />
        </button>
        <button
          type="button"
          className={`segment-btn icon-only ${
            viewMode === 'list' ? 'active' : ''
          }`}
          title="紧凑列表视图"
          aria-label="紧凑列表视图"
          aria-pressed={viewMode === 'list'}
          onClick={() => setViewMode('list')}
        >
          <List size={14} />
        </button>
      </div>
    </>
  );
}

const sourceNames: Record<string, string> = {
  local_only: '本地作品',
  cloud_only: 'DLsite 云端',
  dlsite: 'DLsite 编号作品',
  local: '纯本地无编号作品',
};

export function ActiveFilters({ controls }: { controls: LibraryControls }) {
  const { filters, activeKeys, clearFilter, clearFilters } = controls;
  if (!activeKeys.length) return null;
  const chips: Record<keyof LibraryFilters, [string, string]> = {
    activeCv: ['声优', `声优：${filters.activeCv}`],
    activeCircle: ['社团', `社团：${filters.activeCircle}`],
    activeTag: ['标签', `标签：${filters.activeTag}`],
    onlySubtitled: ['含字幕', '含字幕'],
    onlyArchive: ['压缩包直读', '压缩包直读'],
    statusFilter: ['进度', `进度：${filters.statusFilter}`],
    minRating: ['评分', `评分：${filters.minRating}星+`],
    ageFilter: ['分级', `分级：${filters.ageFilter}`],
    sourceFilter: [
      '来源',
      `来源：${sourceNames[filters.sourceFilter] ?? filters.sourceFilter}`,
    ],
  };

  return (
    <div className="active-filters-strip">
      {activeKeys.map((key) => {
        const [label, value] = chips[key];
        return (
          <span key={key} className="chip active">
            {value}
            <button
              type="button"
              className="chip-dismiss"
              aria-label={`移除${label}筛选`}
              onClick={() => clearFilter(key)}
            >
              <X size={12} />
            </button>
          </span>
        );
      })}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={clearFilters}
      >
        清除全部
      </button>
    </div>
  );
}
