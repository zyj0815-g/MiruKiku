import { PanelLeftOpen, Search, X } from 'lucide-react';
import type { WorkDetail } from '../types';
import { ActiveFilters, LibraryToolbar } from './LibraryToolbar';
import { getNavKey, isWorksNav, type NavSection } from './navigation';
import type { LibraryControls } from './useLibraryFilters';

interface WorkspaceHeaderProps {
  nav: NavSection;
  selectedWork: WorkDetail | null;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  sectionHeading: string;
  headingCount: number | null;
  activeSearchValue: string;
  onSearchChange: (value: string) => void;
  controls: LibraryControls;
  refreshWorks: () => Promise<void>;
}

export function WorkspaceHeader({
  nav,
  selectedWork,
  sidebarCollapsed,
  onExpandSidebar,
  sectionHeading,
  headingCount,
  activeSearchValue,
  onSearchChange,
  controls,
  refreshWorks,
}: WorkspaceHeaderProps) {
  const isLocalListView = !selectedWork && isWorksNav(nav);
  const activeSearchPlaceholder =
    nav.type === 'dlsitePurchases'
      ? '搜索已购 RJ/BJ/VJ 号、标题、社团、声优...'
      : nav.type === 'facet'
        ? '筛选当前索引名称...'
        : '搜索当前视图...';
  const isMinimalHeader =
    !selectedWork && (nav.type === 'home' || nav.type === 'search');
  return (
    <>
      {isMinimalHeader ? (
        <header
          key="minimal"
          className="minimal-header header-enter"
          data-tauri-drag-region
        >
          {sidebarCollapsed && (
            <button
              id="btn-reopen-sidebar"
              type="button"
              className="sidebar-reopen-btn"
              title="展开侧边栏"
              aria-label="展开侧边栏"
              onClick={onExpandSidebar}
            >
              <PanelLeftOpen size={17} />
            </button>
          )}
          <h1
            key={sectionHeading}
            className="minimal-header-title header-title-swap"
            data-tauri-drag-region
          >
            {sectionHeading}
          </h1>
        </header>
      ) : (
        <header
          key="topbar"
          className="topbar header-enter"
          data-tauri-drag-region
        >
          <div className="topbar-leading" data-tauri-drag-region>
            {sidebarCollapsed && (
              <button
                id="btn-reopen-sidebar"
                type="button"
                className="sidebar-reopen-inline"
                title="展开侧边栏"
                aria-label="展开侧边栏"
                onClick={onExpandSidebar}
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <div className="topbar-title-group" data-tauri-drag-region>
              <h1
                key={selectedWork ? `w-${selectedWork.id}` : sectionHeading}
                className="topbar-title header-title-swap"
                data-tauri-drag-region
              >
                {selectedWork ? selectedWork.title : sectionHeading}
              </h1>
              {headingCount !== null && (
                <span className="topbar-count" data-tauri-drag-region>
                  {headingCount}
                </span>
              )}
            </div>
          </div>

          {!selectedWork && (
            <div className="search-box">
              <Search size={14} />
              <input
                id="global-search-input"
                type="text"
                className="search-input"
                placeholder={activeSearchPlaceholder}
                value={activeSearchValue}
                onChange={(e) => onSearchChange(e.target.value)}
              />
              {activeSearchValue && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="清空搜索"
                  onClick={() => onSearchChange('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          <div className="topbar-actions">
            {isLocalListView && (
              <LibraryToolbar
                key={getNavKey(nav)}
                controls={controls}
                refreshWorks={refreshWorks}
              />
            )}
          </div>
        </header>
      )}
      {isLocalListView && <ActiveFilters controls={controls} />}
    </>
  );
}
