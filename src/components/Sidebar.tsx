import {
  Archive,
  BookOpen,
  ChevronDown,
  Cloud,
  Download,
  Folder,
  Gamepad2,
  Headphones,
  Heart,
  History,
  House,
  LibraryBig,
  MicVocal,
  PanelLeft,
  Plus,
  Settings,
  Tag,
  Trash2,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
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
  | { type: 'tasks' }
  | { type: 'workType'; workType: 'audio' | 'comic' | 'game' | 'mixed' }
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
  activeDownloads: number;
  onNavigate: (next: NavSection) => void;
  onToggleCollapse: () => void;
  onOpenMediaSettings: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onCreateCollection: (name: string) => Promise<void>;
  onDeleteCollection: (id: number) => Promise<void>;
}

export function Sidebar(props: SidebarProps) {
  const {
    collapsed,
    active,
    collections,
    onNavigate,
    activeDownloads,
    metadataProgress,
  } = props;
  const [creating, create] = useState(false);
  const [draft, setDraft] = useState('');
  const [folded, fold] = useState<string[]>([]);
  const { openMenu } = useContextMenu();
  const current = (n: NavSection) =>
    n.type === active.type &&
    (n.type !== 'workType' ||
      (active.type === 'workType' && n.workType === active.workType)) &&
    (n.type !== 'collection' ||
      (active.type === 'collection' &&
        n.collectionId === active.collectionId)) &&
    (n.type !== 'facet' ||
      (active.type === 'facet' && n.facet === active.facet));
  function link(
    n: NavSection,
    name: string,
    Icon: LucideIcon,
    count?: number,
    color?: string,
  ) {
    return (
      <button
        type="button"
        aria-label={name}
        title={name + (count ? ' · ' + count : '')}
        aria-current={current(n) ? 'page' : undefined}
        className="rail-link"
        onClick={() => onNavigate(n)}
        onContextMenu={
          n.type === 'collection'
            ? (e) => {
                e.preventDefault();
                openMenu(e, [
                  {
                    id: 'delete',
                    label: '删除收藏夹',
                    icon: <Trash2 size={15} />,
                    onSelect: () =>
                      void props.onDeleteCollection(n.collectionId),
                  },
                ]);
              }
            : undefined
        }
      >
        <Icon size={18} style={{ color }} /> <span>{name}</span>
        {n.type === 'tasks' &&
          (activeDownloads > 0 || metadataProgress?.running) && <i />}
      </button>
    );
  }
  function group(name: string, children: React.ReactNode, add = false) {
    const hidden = folded.includes(name);
    return (
      <section className="rail-group">
        <div className="rail-heading">
          <button
            aria-expanded={!hidden}
            onClick={() =>
              fold(
                hidden ? folded.filter((v) => v !== name) : [...folded, name],
              )
            }
          >
            {name}
            <ChevronDown size={12} />
          </button>
          {add && (
            <button
              aria-label="新建收藏夹"
              title="新建收藏夹"
              onClick={() => {
                fold(folded.filter((v) => v !== name));
                create(!creating);
              }}
            >
              <Plus size={16} />
            </button>
          )}
        </div>
        {(!hidden || collapsed) && children}
      </section>
    );
  }
  return (
    <aside className="media-rail">
      <header data-tauri-drag-region>
        {!collapsed && (
          <button
            className="rail-logo"
            onClick={() => onNavigate({ type: 'home' })}
          >
            <img src="/icon.png" alt="見聴" />
            MiruKiku
          </button>
        )}
        <button
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          onClick={props.onToggleCollapse}
        >
          <PanelLeft size={18} />
        </button>
      </header>
      <nav aria-label="媒体库导航">
        {link({ type: 'home' }, '主页', House)}
        {link({ type: 'recent' }, '最近播放', History)}
        {link({ type: 'favorites' }, '我的喜爱', Heart, props.favoritesCount)}
        {group(
          '媒体库',
          <>
            {link(
              { type: 'all' },
              '全部作品',
              LibraryBig,
              props.stats?.totalWorks,
            )}
            {link(
              { type: 'workType', workType: 'audio' },
              '音声 / ASMR',
              Headphones,
              props.stats?.audioWorks,
            )}
            {link(
              { type: 'workType', workType: 'comic' },
              '漫画 / CG',
              BookOpen,
              props.stats?.comicWorks,
            )}
            {link(
              { type: 'workType', workType: 'game' },
              '游戏',
              Gamepad2,
              props.stats?.gameWorks,
            )}
            {link(
              { type: 'workType', workType: 'mixed' },
              '其他资源',
              Archive,
              props.stats?.mixedWorks,
            )}
          </>,
        )}
        {group(
          '浏览',
          <>
            {link({ type: 'facet', facet: 'cv' }, '声优', MicVocal)}
            {link({ type: 'facet', facet: 'circle' }, '社团', UsersRound)}
            {link({ type: 'facet', facet: 'tag' }, '标签', Tag)}
          </>,
        )}
        {group(
          '收藏夹',
          <>
            {creating && !collapsed && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.trim())
                    void props.onCreateCollection(draft.trim()).then(() => {
                      setDraft('');
                      create(false);
                    });
                }}
              >
                <input
                  autoFocus
                  className="input"
                  value={draft}
                  placeholder="输入名称并回车"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') create(false);
                  }}
                />
              </form>
            )}
            {collections.map((c) => (
              <div key={c.id} className="rail-folder">
                {link(
                  { type: 'collection', collectionId: c.id },
                  c.name,
                  Folder,
                  c.workCount,
                  c.color,
                )}
                {!collapsed && (
                  <button
                    title="删除收藏夹"
                    aria-label={'删除收藏夹 ' + c.name}
                    onClick={() => void props.onDeleteCollection(c.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </>,
          true,
        )}
      </nav>
      <div className="rail-base">
        {link(
          { type: 'dlsitePurchases' },
          'DLsite 已购',
          Cloud,
          props.dlsiteAccount?.purchaseCount,
        )}
        {link({ type: 'tasks' }, '任务中心', Download, activeDownloads)}
        <button
          className="rail-link"
          aria-label="设置"
          title="设置 (Ctrl+,)"
          onClick={props.onOpenSettings}
        >
          <Settings size={18} />
          <span>设置</span>
        </button>
      </div>
    </aside>
  );
}
