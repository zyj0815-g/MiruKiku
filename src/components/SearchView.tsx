import {
  Archive,
  BookOpen,
  Building2,
  Captions,
  Cloud,
  Headphones,
  Mic,
  Star,
  Tag,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/bridge';
import type { DlsiteAccountStatus, FacetItem, WorkSummary } from '../types';
import type { NavSection } from './Sidebar';
import type { usePagination } from '../hooks/usePagination';
import { Pagination } from './Pagination';
import { WorkCard } from './WorkCard';

interface SearchViewProps {
  initialQuery: string;
  chip: SearchChip;
  setChip: (chip: SearchChip) => void;
  page: ReturnType<typeof usePagination>;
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

export type SearchChip = 'all' | 'audio' | 'comic' | 'subtitled' | 'archive';

export function SearchView({
  initialQuery,
  chip,
  setChip,
  page,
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
  const trimmed = initialQuery.trim();
  const { limit, offset, clamp } = page;
  const [retry, setRetry] = useState(0);
  const request = JSON.stringify([trimmed, chip, offset, retry]);
  const [response, setResponse] = useState({
    request: '',
    items: [] as WorkSummary[],
    total: 0,
    failed: false,
  });
  const { total, failed, items: results } = response;
  const loading = response.request !== request;

  useEffect(() => {
    if (!trimmed && chip === 'all') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .listWorks({
          search: trimmed || undefined,
          workType:
            chip === 'audio' ? 'audio' : chip === 'comic' ? 'comic' : undefined,
          hasSubtitles: chip === 'subtitled' ? true : undefined,
          isArchive: chip === 'archive' ? true : undefined,
          sortBy: 'last_played_at',
          sortDir: 'desc',
          limit,
          offset,
        })
        .then((wResp) => {
          if (cancelled) return;
          clamp(wResp.total);
          setResponse({
            request,
            items: wResp.items,
            total: wResp.total,
            failed: false,
          });
        })
        .catch(() => {
          if (!cancelled)
            setResponse({ request, items: [], total: 0, failed: true });
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, chip, limit, offset, clamp, request]);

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
    return tags
      .filter((t) => t.name.toLowerCase().includes(lower))
      .slice(0, 10);
  }, [trimmed, tags]);

  const showDiscovery = !trimmed && chip === 'all';

  return (
    <div className="search-view">
      <div className="search-hero-wrap">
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
              aria-pressed={chip === id}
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
        <div className="empty-state" role="status">
          <p>正在搜索媒体库...</p>
        </div>
      ) : failed ? (
        <div className="empty-state" role="alert">
          <p>搜索失败</p>
          <button
            type="button"
            className="btn"
            onClick={() => setRetry((n) => n + 1)}
          >
            重试
          </button>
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
                <h2 className="home-section-title">匹配作品 ({total})</h2>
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
              <Pagination page={page} total={total} />
            </section>
          )}

          {results.length === 0 &&
            matchedCvs.length === 0 &&
            matchedCircles.length === 0 &&
            matchedTags.length === 0 && (
              <div className="empty-state">
                <h3>没有找到与「{trimmed}」匹配的内容</h3>
                <p>
                  试试搜索 RJ / BJ / VJ 号、声优姓名、社团名或切换快捷筛选。
                </p>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
