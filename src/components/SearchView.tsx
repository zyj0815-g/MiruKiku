import {
  Archive,
  BookOpen,
  Building2,
  Captions,
  Cloud,
  Headphones,
  Mic,
  Search,
  Star,
  Tag,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/bridge';
import type {
  DlsiteAccountStatus,
  FacetItem,
  WorkSummary,
} from '../types';
import type { NavSection } from '../workspace/navigation';
import { WorkCard } from './WorkCard';

interface SearchViewProps {
  initialQuery: string;
  onQueryChange: (q: string) => void;
  cvs: FacetItem[];
  circles: FacetItem[];
  tags: FacetItem[];
  dlsiteAccount: DlsiteAccountStatus;
  onOpenWork: (work: WorkSummary) => void;
  onQuickAction: (work: WorkSummary) => void;
  onWorkContextMenu?: (e: React.MouseEvent, work: WorkSummary) => void;
  onFilterByFacet: (facet: 'cv' | 'circle' | 'tag', value: string) => void;
  onNavigate: (next: NavSection) => void;
  onOpenDlsitePurchasesWithSearch: (q: string) => void;
}

type SearchChip = 'all' | 'audio' | 'comic' | 'subtitled' | 'archive';

export function SearchView({
  initialQuery,
  onQueryChange,
  cvs,
  circles,
  tags,
  dlsiteAccount,
  onOpenWork,
  onQuickAction,
  onWorkContextMenu,
  onFilterByFacet,
  onNavigate,
  onOpenDlsitePurchasesWithSearch,
}: SearchViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [chip, setChip] = useState<SearchChip>('all');
  const [results, setResults] = useState<WorkSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  const trimmed = query.trim();

  useEffect(() => {
    onQueryChange(query);
  }, [query, onQueryChange]);

  useEffect(() => {
    if (!trimmed && chip === 'all') {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void api
        .listWorks({
          search: trimmed || undefined,
          workType:
            chip === 'audio' ? 'audio' : chip === 'comic' ? 'comic' : undefined,
          hasSubtitles: chip === 'subtitled' ? true : undefined,
          isArchive: chip === 'archive' ? true : undefined,
          sortBy: 'last_played_at',
          sortDir: 'desc',
          limit: 120,
        })
        .then((wResp) => {
          if (cancelled) return;
          setResults(wResp.items);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, chip]);

  const matchedCvs = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLowerCase();
    return cvs.filter((c) => c.name.toLowerCase().includes(lower)).slice(0, 8);
  }, [trimmed, cvs]);

  const matchedCircles = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLowerCase();
    return circles
      .filter((c) => c.name.toLowerCase().includes(lower))
      .slice(0, 8);
  }, [trimmed, circles]);

  const matchedTags = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLowerCase();
    return tags.filter((t) => t.name.toLowerCase().includes(lower)).slice(0, 10);
  }, [trimmed, tags]);

  const showDiscovery = !trimmed && chip === 'all';

  return (
    <div className="search-view">
      {/* Large centered Apple-style frosted search pill */}
      <div className="search-hero-wrap">
        <div className="search-hero-bar">
          <Search size={18} />
          <input
            id="dedicated-search-input"
            type="text"
            autoFocus
            placeholder="搜索作品、RJ/BJ/VJ 号、声优、社团、标签或压缩包内文件..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              aria-label="清空搜索词"
              onClick={() => setQuery('')}
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="search-chip-row" role="group" aria-label="快捷筛选">
          {(
            [
              ['all', '全部', null],
              ['audio', '音声 / ASMR', <Headphones key="a" size={13} />],
              ['comic', '漫画 / CG', <BookOpen key="c" size={13} />],
              ['subtitled', '含字幕', <Captions key="s" size={13} />],
              ['archive', '压缩包直读', <Archive key="r" size={13} />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              className={`chip ${chip === id ? 'active' : ''}`}
              onClick={() => setChip(id)}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>

      {showDiscovery ? (
        <div className="search-discovery">
          <h2 className="home-section-title">浏览分类</h2>
          <div className="search-quick-grid">
            <button
              type="button"
              className="search-browse-tile tone-blue"
              onClick={() => onNavigate({ type: 'facet', facet: 'cv' })}
            >
              <Mic size={20} />
              <span>声优 (CV)</span>
              <span className="search-tile-count">{cvs.length}</span>
            </button>
            <button
              type="button"
              className="search-browse-tile tone-purple"
              onClick={() => onNavigate({ type: 'facet', facet: 'circle' })}
            >
              <Building2 size={20} />
              <span>社团 / 制作方</span>
              <span className="search-tile-count">{circles.length}</span>
            </button>
            <button
              type="button"
              className="search-browse-tile tone-rose"
              onClick={() => onNavigate({ type: 'facet', facet: 'tag' })}
            >
              <Tag size={20} />
              <span>标签分类</span>
              <span className="search-tile-count">{tags.length}</span>
            </button>
            <button
              type="button"
              className="search-browse-tile tone-green"
              onClick={() => onNavigate({ type: 'dlsitePurchases' })}
            >
              <Cloud size={20} />
              <span>DLsite 已购</span>
              <span className="search-tile-count">
                {dlsiteAccount.purchaseCount}
              </span>
            </button>
            <button
              type="button"
              className="search-browse-tile tone-amber"
              onClick={() => onNavigate({ type: 'favorites' })}
            >
              <Star size={20} />
              <span>喜爱作品</span>
            </button>
          </div>

          {cvs.length > 0 && (
            <div className="search-facet-block">
              <h3 className="search-sub-heading">热门声优</h3>
              <div className="search-pill-cloud">
                {cvs.slice(0, 14).map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    className="clickable-pill cv"
                    onClick={() => onFilterByFacet('cv', c.name)}
                  >
                    {c.name}
                    <span className="search-pill-cnt">{c.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tags.length > 0 && (
            <div className="search-facet-block">
              <h3 className="search-sub-heading">常用标签</h3>
              <div className="search-pill-cloud">
                {tags.slice(0, 18).map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    className="clickable-pill"
                    onClick={() => onFilterByFacet('tag', t.name)}
                  >
                    {t.name}
                    <span className="search-pill-cnt">{t.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : loading ? (
        <div className="empty-state">
          <p>正在搜索媒体库...</p>
        </div>
      ) : (
        <div className="search-results">
          {(matchedCvs.length > 0 ||
            matchedCircles.length > 0 ||
            matchedTags.length > 0) && (
            <div className="search-facet-block">
              <h3 className="search-sub-heading">匹配的索引维度</h3>
              <div className="search-pill-cloud">
                {matchedCvs.map((c) => (
                  <button
                    key={`cv-${c.name}`}
                    type="button"
                    className="clickable-pill cv"
                    onClick={() => onFilterByFacet('cv', c.name)}
                  >
                    <Mic size={12} />
                    {c.name}
                    <span className="search-pill-cnt">{c.count}</span>
                  </button>
                ))}
                {matchedCircles.map((c) => (
                  <button
                    key={`ci-${c.name}`}
                    type="button"
                    className="clickable-pill"
                    onClick={() => onFilterByFacet('circle', c.name)}
                  >
                    <Building2 size={12} />
                    {c.name}
                    <span className="search-pill-cnt">{c.count}</span>
                  </button>
                ))}
                {matchedTags.map((t) => (
                  <button
                    key={`tg-${t.name}`}
                    type="button"
                    className="clickable-pill"
                    onClick={() => onFilterByFacet('tag', t.name)}
                  >
                    <Tag size={12} />
                    {t.name}
                    <span className="search-pill-cnt">{t.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.length > 0 && (
            <section className="home-section">
              <div className="home-section-header">
                <h2 className="home-section-title">
                  匹配作品 ({results.length})
                </h2>
                {dlsiteAccount.purchaseCount > 0 && trimmed && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onOpenDlsitePurchasesWithSearch(trimmed)}
                  >
                    前往 DLsite 已购管理
                  </button>
                )}
              </div>
              <div className="work-grid">
                {results.map((w) => (
                  <WorkCard
                    key={`${w.isCloudOnly ? 'cloud' : 'local'}-${w.id}`}
                    work={w}
                    viewMode="grid"
                    onOpen={onOpenWork}
                    onQuickAction={onQuickAction}
                    onContextMenu={onWorkContextMenu}
                  />
                ))}
              </div>
            </section>
          )}

          {results.length === 0 &&
            matchedCvs.length === 0 &&
            matchedCircles.length === 0 &&
            matchedTags.length === 0 && (
              <div className="empty-state">
                <h3>没有找到与「{trimmed}」匹配的内容</h3>
                <p>试试搜索 RJ / BJ / VJ 号、声优姓名、社团名或切换快捷筛选。</p>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
