import {
  BookOpen,
  Building2,
  ChevronDown,
  Clock,
  Cloud,
  FolderHeart,
  Gamepad2,
  Headphones,
  Home,
  LayoutGrid,
  Loader2,
  Mic,
  Monitor,
  Moon,
  PanelLeftClose,
  Pin,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type {
  AppSettings,
  Collection,
  DlsiteAccountStatus,
  LibraryStats,
  MetadataFetchProgress,
} from '../types';
import { useContextMenu } from './ContextMenu';

export type NavSection =
  | { type: 'home' }
  | { type: 'search' }
  | { type: 'favorites' }
  | { type: 'all' }
  | { type: 'recent' }
  | { type: 'workType'; workType: 'audio' | 'comic' | 'game' }
  | { type: 'facet'; facet: 'cv' | 'circle' | 'tag' }
  | { type: 'collection'; collectionId: number }
  | { type: 'dlsitePurchases' };

interface SidebarProps {
  active: NavSection;
  stats: LibraryStats | null;
  collections: Collection[];
  dlsiteAccount: DlsiteAccountStatus | null;
  theme: AppSettings['theme'];
  favoritesCount?: number;
  metadataProgress?: MetadataFetchProgress | null;
  collapsed: boolean;
  onNavigate: (next: NavSection) => void;
  onToggleCollapse: () => void;
  onOpenMediaSettings: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onCreateCollection: (name: string) => Promise<void>;
  onDeleteCollection: (id: number) => Promise<void>;
}

export function Sidebar({
  active,
  stats,
  collections,
  dlsiteAccount,
  theme,
  favoritesCount,
  metadataProgress,
  collapsed,
  onNavigate,
  onToggleCollapse,
  onOpenMediaSettings,
  onOpenSettings,
  onToggleTheme,
  onCreateCollection,
  onDeleteCollection,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const { openMenu } = useContextMenu();

  // Sliding active pill indicator state & refs
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasInitRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const trackRafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const collapseTrackRef = useRef(false);
  const [pillVisible, setPillVisible] = useState(false);
  const [pillReady, setPillReady] = useState(false);
  const [collapseTracking, setCollapseTracking] = useState(false);
  const [pillStyle, setPillStyle] = useState<CSSProperties>({
    opacity: 0,
    transform: 'translate3d(0, 0, 0)',
    width: 0,
    height: 0,
  });

  const hidePill = useCallback(() => {
    setPillVisible(false);
    setPillStyle((prev) => (prev.opacity === 0 ? prev : { ...prev, opacity: 0 }));
  }, []);

  const stopCollapseTracking = useCallback(() => {
    if (trackRafRef.current !== null) {
      cancelAnimationFrame(trackRafRef.current);
      trackRafRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (collapseTrackRef.current) {
      collapseTrackRef.current = false;
      setCollapseTracking(false);
    }
  }, []);

  const measurePill = useCallback(
    (shouldScrollIntoView = false) => {
      const scrollEl = scrollRef.current;
      if (!scrollEl) {
        hidePill();
        return;
      }

      const activeEl = scrollEl.querySelector<HTMLElement>('.nav-item.active');
      if (
        !activeEl ||
        activeEl.closest('.sidebar-collapse.collapsed') !== null
      ) {
        hidePill();
        return;
      }

      const scrollRect = scrollEl.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();
      if (activeRect.width <= 0 || activeRect.height <= 0) {
        hidePill();
        return;
      }

      // Hide pill while any enclosing .sidebar-collapse-inner clips the active item
      // so the button uses its native clipped active background until fully revealed.
      let ancestor: HTMLElement | null = activeEl.parentElement;
      while (ancestor && ancestor !== scrollEl) {
        if (ancestor.classList.contains('sidebar-collapse-inner')) {
          const innerRect = ancestor.getBoundingClientRect();
          if (
            innerRect.height < activeRect.height * 0.9 ||
            activeRect.bottom > innerRect.bottom + 1 ||
            activeRect.top < innerRect.top - 1
          ) {
            hidePill();
            return;
          }
        }
        ancestor = ancestor.parentElement;
      }

      const top = activeRect.top - scrollRect.top + scrollEl.scrollTop;
      const left = activeRect.left - scrollRect.left + scrollEl.scrollLeft;
      const width = activeRect.width;
      const height = activeRect.height;
      const transform = `translate3d(${left}px, ${top}px, 0)`;
      const widthPx = `${width}px`;
      const heightPx = `${height}px`;

      setPillStyle((prev) =>
        prev.opacity === 1 &&
        prev.transform === transform &&
        prev.width === widthPx &&
        prev.height === heightPx
          ? prev
          : {
              transform,
              width: widthPx,
              height: heightPx,
              opacity: 1,
            },
      );
      setPillVisible(true);

      if (!hasInitRef.current) {
        hasInitRef.current = true;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setPillReady(true);
        });
      }

      if (shouldScrollIntoView) {
        const viewTop = scrollEl.scrollTop;
        const viewBottom = viewTop + scrollEl.clientHeight;
        if (top < viewTop || top + height > viewBottom) {
          activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    },
    [hidePill],
  );

  // Active nav switch: cancel collapse tracking so normal glide uses spring transition
  useLayoutEffect(() => {
    stopCollapseTracking();
    measurePill(true);
  }, [active, stopCollapseTracking, measurePill]);

  // Re-measure when collection list, inline add input, or group state changes
  useLayoutEffect(() => {
    measurePill(false);
  }, [libraryOpen, pinnedOpen, collections.length, creating, measurePill]);

  // Start frame-by-frame pill tracking (no-transition) when a collapsible group animates
  const startCollapseTracking = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    stopCollapseTracking();
    collapseTrackRef.current = true;
    setCollapseTracking(true);

    const tick = () => {
      if (!collapseTrackRef.current) return;
      measurePill(false);
      trackRafRef.current = requestAnimationFrame(tick);
    };
    trackRafRef.current = requestAnimationFrame(tick);

    settleTimerRef.current = window.setTimeout(() => {
      measurePill(false);
      stopCollapseTracking();
    }, 380);
  }, [measurePill, stopCollapseTracking]);

  const handleToggleLibrary = () => {
    startCollapseTracking();
    setLibraryOpen((v) => !v);
  };

  const handleTogglePinned = () => {
    startCollapseTracking();
    setPinnedOpen((v) => !v);
  };

  const handleOpenNewCollection = () => {
    if (!pinnedOpen) {
      startCollapseTracking();
      setPinnedOpen(true);
    }
    setCreating((v) => !v);
  };

  // Observe container resize & collapse transition end
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    const ro = new ResizeObserver(() => {
      measurePill(false);
    });
    ro.observe(scrollEl);

    const onTransitionEnd = (e: TransitionEvent) => {
      if (
        e.propertyName === 'grid-template-rows' &&
        e.target instanceof HTMLElement &&
        e.target.classList.contains('sidebar-collapse')
      ) {
        measurePill(false);
        stopCollapseTracking();
      }
    };
    scrollEl.addEventListener('transitionend', onTransitionEnd);

    return () => {
      ro.disconnect();
      scrollEl.removeEventListener('transitionend', onTransitionEnd);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      stopCollapseTracking();
    };
  }, [measurePill, stopCollapseTracking]);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreateCollection(trimmed);
    setNewName('');
    setCreating(false);
  };

  const themeTitle =
    theme === 'system'
      ? '外观：跟随系统（点击切换浅色）'
      : theme === 'light'
        ? '外观：浅色（点击切换纯黑）'
        : '外观：纯黑（点击跟随系统）';

  return (
    <aside
      className={`sidebar ${collapsed ? 'collapsed' : ''}`}
      aria-label="主导航栏"
      aria-hidden={collapsed}
    >
      {/* Top Action Bar: brand header left + circle collapse right */}
      <div className="sidebar-top-bar" data-tauri-drag-region>
        <div className="sidebar-brand" data-tauri-drag-region>
          <span className="sidebar-brand-mark" data-tauri-drag-region>
            見聴
          </span>
          <span className="sidebar-brand-title" data-tauri-drag-region>
            MiruKiku
          </span>
        </div>
        <button
          id="btn-toggle-sidebar"
          type="button"
          className="sidebar-circle-btn"
          title="收起侧边栏"
          aria-label="收起侧边栏"
          onClick={onToggleCollapse}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div
        ref={scrollRef}
        className={`sidebar-scroll ${pillVisible ? 'has-sliding-pill' : ''}`}
      >
        <div
          className={`sidebar-active-pill ${pillReady && !collapseTracking ? '' : 'no-transition'}`}
          style={pillStyle}
          aria-hidden="true"
        />
        {/* Primary Navigation */}
        <nav className="nav-list" aria-label="主要导航">
          <button
            id="nav-search"
            type="button"
            className={`nav-item ${active.type === 'search' ? 'active' : ''}`}
            onClick={() => onNavigate({ type: 'search' })}
          >
            <Search size={16} />
            <span className="nav-item-label">搜索</span>
          </button>
          <button
            id="nav-home"
            type="button"
            className={`nav-item ${active.type === 'home' ? 'active' : ''}`}
            onClick={() => onNavigate({ type: 'home' })}
          >
            <Home size={16} />
            <span className="nav-item-label">主页</span>
          </button>
          <button
            id="nav-dlsite-purchases"
            type="button"
            className={`nav-item ${
              active.type === 'dlsitePurchases' ? 'active' : ''
            }`}
            onClick={() => onNavigate({ type: 'dlsitePurchases' })}
          >
            <Cloud size={16} />
            <span className="nav-item-label">DLsite 已购</span>
            <span
              className={`dlsite-nav-dot ${
                dlsiteAccount?.loggedIn ? 'on' : ''
              }`}
              title={dlsiteAccount?.loggedIn ? '已登录' : '未登录'}
            />
            {(dlsiteAccount?.purchaseCount ?? 0) > 0 && (
              <span className="nav-count">{dlsiteAccount?.purchaseCount}</span>
            )}
          </button>
          <button
            id="nav-all-works"
            type="button"
            className={`nav-item ${active.type === 'all' ? 'active' : ''}`}
            onClick={() => onNavigate({ type: 'all' })}
          >
            <LayoutGrid size={16} />
            <span className="nav-item-label">全部作品</span>
            {(stats?.totalWorks ?? 0) > 0 && (
              <span className="nav-count">{stats?.totalWorks}</span>
            )}
          </button>
        </nav>

        {/* Collapsible Library Section */}
        <div className="sidebar-group">
          <button
            type="button"
            className="sidebar-group-toggle"
            aria-expanded={libraryOpen}
            onClick={handleToggleLibrary}
          >
            <span>资料库</span>
            <ChevronDown
              size={14}
              className={`sidebar-chevron ${libraryOpen ? 'open' : ''}`}
            />
          </button>

          <div
            className={`sidebar-collapse ${libraryOpen ? '' : 'collapsed'}`}
            aria-hidden={!libraryOpen}
            inert={!libraryOpen || undefined}
          >
            <div className="sidebar-collapse-inner">
              <div className="sidebar-group-body">
              {/* Sub-collapsible Pinned & Collections */}
              <div className="sidebar-subgroup">
                <div className="sidebar-subgroup-head">
                  <button
                    type="button"
                    className="sidebar-sub-toggle"
                    aria-expanded={pinnedOpen}
                    onClick={handleTogglePinned}
                  >
                    <Pin size={14} className="sidebar-pin-icon" />
                    <span>置顶与收藏夹</span>
                    <ChevronDown
                      size={13}
                      className={`sidebar-chevron ${pinnedOpen ? 'open' : ''}`}
                    />
                  </button>
                  <button
                    id="btn-new-collection"
                    type="button"
                    className="sidebar-mini-add"
                    title="新建收藏夹"
                    aria-label="新建收藏夹"
                    onClick={handleOpenNewCollection}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div
                  className={`sidebar-collapse ${pinnedOpen ? '' : 'collapsed'}`}
                  aria-hidden={!pinnedOpen}
                  inert={!pinnedOpen || undefined}
                >
                  <div className="sidebar-collapse-inner">
                    <div className="nav-list">
                    <button
                      id="nav-favorites"
                      type="button"
                      className={`nav-item nav-item-thumb ${
                        active.type === 'favorites' ? 'active' : ''
                      }`}
                      onClick={() => onNavigate({ type: 'favorites' })}
                    >
                      <span className="sidebar-thumb-icon fav" aria-hidden="true">
                        <Star size={12} fill="currentColor" />
                      </span>
                      <span className="nav-item-label">喜爱作品</span>
                      {typeof favoritesCount === 'number' && favoritesCount > 0 && (
                        <span className="nav-count">{favoritesCount}</span>
                      )}
                    </button>

                    {creating && (
                      <div className="inline-add-box">
                        <input
                          type="text"
                          placeholder="收藏夹名称..."
                          value={newName}
                          autoFocus
                          onChange={(e) => setNewName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCreate();
                            if (e.key === 'Escape') setCreating(false);
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void handleCreate()}
                        >
                          添加
                        </button>
                      </div>
                    )}

                    {collections.map((c) => (
                      <div
                        key={c.id}
                        className="sidebar-collection-row"
                        onContextMenu={(e) =>
                          openMenu(e, [
                            {
                              id: 'open',
                              label: `打开「${c.name}」`,
                              icon: <FolderHeart size={13} />,
                              onSelect: () =>
                                onNavigate({
                                  type: 'collection',
                                  collectionId: c.id,
                                }),
                            },
                            { type: 'separator', id: 'sep' },
                            {
                              id: 'del',
                              label: '删除收藏夹',
                              icon: <Trash2 size={13} />,
                              danger: true,
                              onSelect: () => void onDeleteCollection(c.id),
                            },
                          ])
                        }
                      >
                        <button
                          type="button"
                          className={`nav-item nav-item-thumb ${
                            active.type === 'collection' &&
                            active.collectionId === c.id
                              ? 'active'
                              : ''
                          }`}
                          onClick={() =>
                            onNavigate({ type: 'collection', collectionId: c.id })
                          }
                        >
                          <span
                            className="sidebar-thumb-icon"
                            style={{ backgroundColor: c.color }}
                            aria-hidden="true"
                          >
                            <FolderHeart size={12} />
                          </span>
                          <span className="nav-item-label">{c.name}</span>
                          <span className="nav-count">{c.workCount}</span>
                        </button>
                        <button
                          type="button"
                          className="sidebar-row-del"
                          title="删除收藏夹"
                          aria-label={`删除收藏夹 ${c.name}`}
                          onClick={() => void onDeleteCollection(c.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Library category links */}
              <nav className="nav-list" aria-label="资料库分类">
                <button
                  id="nav-recent-works"
                  type="button"
                  className={`nav-item ${active.type === 'recent' ? 'active' : ''}`}
                  onClick={() => onNavigate({ type: 'recent' })}
                >
                  <Clock size={16} />
                  <span className="nav-item-label">最近播放</span>
                </button>
                <button
                  id="nav-audio-works"
                  type="button"
                  className={`nav-item ${
                    active.type === 'workType' && active.workType === 'audio'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() =>
                    onNavigate({ type: 'workType', workType: 'audio' })
                  }
                >
                  <Headphones size={16} />
                  <span className="nav-item-label">音声 / ASMR</span>
                  {(stats?.audioWorks ?? 0) > 0 && (
                    <span className="nav-count">{stats?.audioWorks}</span>
                  )}
                </button>
                <button
                  id="nav-comic-works"
                  type="button"
                  className={`nav-item ${
                    active.type === 'workType' && active.workType === 'comic'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() =>
                    onNavigate({ type: 'workType', workType: 'comic' })
                  }
                >
                  <BookOpen size={16} />
                  <span className="nav-item-label">漫画 / CG / PDF</span>
                  {(stats?.comicWorks ?? 0) > 0 && (
                    <span className="nav-count">{stats?.comicWorks}</span>
                  )}
                </button>
                <button
                  id="nav-game-works"
                  type="button"
                  className={`nav-item ${
                    active.type === 'workType' && active.workType === 'game'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() =>
                    onNavigate({ type: 'workType', workType: 'game' })
                  }
                >
                  <Gamepad2 size={16} />
                  <span className="nav-item-label">游戏 / 归档</span>
                  {(stats?.gameWorks ?? 0) > 0 && (
                    <span className="nav-count">{stats?.gameWorks}</span>
                  )}
                </button>
                <button
                  id="nav-facet-cv"
                  type="button"
                  className={`nav-item ${
                    active.type === 'facet' && active.facet === 'cv'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() => onNavigate({ type: 'facet', facet: 'cv' })}
                >
                  <Mic size={16} />
                  <span className="nav-item-label">声优 (CV)</span>
                  {(stats?.totalCvs ?? 0) > 0 && (
                    <span className="nav-count">{stats?.totalCvs}</span>
                  )}
                </button>
                <button
                  id="nav-facet-circle"
                  type="button"
                  className={`nav-item ${
                    active.type === 'facet' && active.facet === 'circle'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() => onNavigate({ type: 'facet', facet: 'circle' })}
                >
                  <Building2 size={16} />
                  <span className="nav-item-label">社团 / 制作方</span>
                  {(stats?.totalCircles ?? 0) > 0 && (
                    <span className="nav-count">{stats?.totalCircles}</span>
                  )}
                </button>
                <button
                  id="nav-facet-tag"
                  type="button"
                  className={`nav-item ${
                    active.type === 'facet' && active.facet === 'tag'
                      ? 'active'
                      : ''
                  }`}
                  onClick={() => onNavigate({ type: 'facet', facet: 'tag' })}
                >
                  <Tag size={16} />
                  <span className="nav-item-label">标签分类</span>
                  {(stats?.totalTags ?? 0) > 0 && (
                    <span className="nav-count">{stats?.totalTags}</span>
                  )}
                </button>
              </nav>
            </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Metadata Fetch Status Pill */}
      {metadataProgress?.running && (
        <button
          type="button"
          className="sidebar-fetch-pill"
          onClick={onOpenMediaSettings}
        >
          <Loader2 size={13} className="spin" />
          <span>
            获取 DLsite 资料 {metadataProgress.completed}/
            {metadataProgress.total}
          </span>
        </button>
      )}

      {/* Pinned Bottom Account Footer matching Screenshot 2 */}
      <div className="sidebar-footer">
        <button
          id="btn-sidebar-account"
          type="button"
          className="sidebar-account-btn"
          title={
            dlsiteAccount?.loggedIn
              ? '管理 DLsite 账号与已购作品'
              : '登录 DLsite 账号'
          }
          onClick={() => onNavigate({ type: 'dlsitePurchases' })}
        >
          <span
            className={`sidebar-account-avatar ${
              dlsiteAccount?.loggedIn ? 'on' : ''
            }`}
          >
            <User size={16} />
          </span>
          <span className="sidebar-account-meta">
            <span className="sidebar-account-title">
              {dlsiteAccount?.loggedIn && dlsiteAccount.customerId
                ? dlsiteAccount.customerId
                : 'DLsite 账号'}
            </span>
            <span className="sidebar-account-sub">
              {dlsiteAccount?.loggedIn
                ? `已登录 · ${dlsiteAccount.purchaseCount} 部`
                : '点击登录'}
            </span>
          </span>
        </button>

        <div className="sidebar-footer-actions">
          <button
            id="btn-toggle-theme"
            type="button"
            className="btn-circle-ghost"
            title={themeTitle}
            aria-label={themeTitle}
            onClick={onToggleTheme}
          >
            {theme === 'system' ? (
              <Monitor size={15} />
            ) : theme === 'dark' ? (
              <Moon size={15} />
            ) : (
              <Sun size={15} />
            )}
          </button>
          <button
            id="btn-open-settings"
            type="button"
            className="btn-circle-ghost"
            title="设置"
            aria-label="设置"
            onClick={onOpenSettings}
          >
            <Settings size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
