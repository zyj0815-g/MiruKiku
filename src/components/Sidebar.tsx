import {
  BookOpen,
  Building2,
  ChevronDown,
  Clock,
  Cloud,
  FolderHeart,
  FolderSync,
  Gamepad2,
  Headphones,
  Home,
  LayoutGrid,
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
import { useState } from 'react';
import type {
  AppSettings,
  Collection,
  DlsiteAccountStatus,
  LibraryStats,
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
  collapsed: boolean;
  onNavigate: (next: NavSection) => void;
  onToggleCollapse: () => void;
  onOpenLibraryManager: () => void;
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
  collapsed,
  onNavigate,
  onToggleCollapse,
  onOpenLibraryManager,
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
      {/* Top Action Bar matching iPadOS 26 Music: pill button left + circle collapse right */}
      <div className="sidebar-top-bar">
        <button
          id="btn-sidebar-library"
          type="button"
          className="sidebar-pill-btn"
          title="管理本地媒体库、扫描与刮削"
          onClick={onOpenLibraryManager}
        >
          <FolderSync size={14} />
          媒体库
        </button>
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

      <div className="sidebar-scroll">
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
            onClick={() => setLibraryOpen((v) => !v)}
          >
            <span>资料库</span>
            <ChevronDown
              size={14}
              className={`sidebar-chevron ${libraryOpen ? 'open' : ''}`}
            />
          </button>

          {libraryOpen && (
            <div className="sidebar-group-body">
              {/* Sub-collapsible Pinned & Collections */}
              <div className="sidebar-subgroup">
                <div className="sidebar-subgroup-head">
                  <button
                    type="button"
                    className="sidebar-sub-toggle"
                    aria-expanded={pinnedOpen}
                    onClick={() => setPinnedOpen((v) => !v)}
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
                    onClick={() => {
                      setPinnedOpen(true);
                      setCreating((v) => !v);
                    }}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                {pinnedOpen && (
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
                )}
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
          )}
        </div>
      </div>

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
            title="偏好、外观与主题色设置"
            aria-label="偏好、外观与主题色设置"
            onClick={onOpenSettings}
          >
            <Settings size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
