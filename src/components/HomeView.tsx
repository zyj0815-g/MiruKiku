import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderSync,
  Gamepad2,
  Headphones,
  Play,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/bridge';
import type {
  DlsiteAccountStatus,
  DlsitePurchasedWork,
  LibraryStats,
  WorkQuery,
  WorkSummary,
} from '../types';
import { workTypeLabel } from '../utils/format';
import type { NavSection } from '../workspace/navigation';
import { CoverBadges } from './CoverBadges';

interface HomeViewProps {
  stats: LibraryStats | null;
  rootsCount: number;
  dlsiteAccount: DlsiteAccountStatus;
  refreshSignal: number;
  onOpenWork: (work: WorkSummary) => void;
  onOpenCloudWork: (workCode: string) => void;
  onQuickAction: (work: WorkSummary) => void;
  onWorkContextMenu?: (e: React.MouseEvent, work: WorkSummary) => void;
  onPurchaseContextMenu?: (
    e: React.MouseEvent,
    purchase: DlsitePurchasedWork,
  ) => void;
  onNavigate: (
    next: NavSection,
    extra?: { onlySubtitled?: boolean; sortBy?: WorkQuery['sortBy'] },
  ) => void;
  onOpenLibraryManager: () => void;
}

interface HeroItem {
  key: string;
  kicker: string;
  title: string;
  subtitle: string;
  coverUrl: string | null;
  code: string | null;
  work?: WorkSummary;
  purchase?: DlsitePurchasedWork;
}

function TypeGlyph({ type }: { type: WorkSummary['workType'] }) {
  if (type === 'comic') return <BookOpen size={18} />;
  if (type === 'game') return <Gamepad2 size={18} />;
  return <Headphones size={18} />;
}

interface HorizontalShelfProps {
  title: string;
  onSeeAll?: () => void;
  children: React.ReactNode;
  variant?: 'hero' | 'standard';
}

function HorizontalShelf({
  title,
  onSeeAll,
  children,
  variant = 'standard',
}: HorizontalShelfProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  const scrollByDir = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(320, el.clientWidth * 0.72),
      behavior: 'smooth',
    });
  };

  return (
    <section className="home-section">
      <div className="home-section-header">
        {onSeeAll ? (
          <button
            type="button"
            className="home-section-title-btn"
            onClick={onSeeAll}
          >
            <span>{title}</span>
            <ChevronRight size={19} strokeWidth={2.4} />
          </button>
        ) : (
          <h2 className="home-section-title">{title}</h2>
        )}

        <div className="home-scroll-btns">
          <button
            type="button"
            className="home-scroll-btn"
            aria-label={`向左滚动${title}`}
            onClick={() => scrollByDir(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="home-scroll-btn"
            aria-label={`向右滚动${title}`}
            onClick={() => scrollByDir(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        className={variant === 'hero' ? 'home-hero-row' : 'home-shelf-row'}
      >
        {children}
      </div>
    </section>
  );
}

export function HomeView({
  stats,
  rootsCount,
  dlsiteAccount,
  refreshSignal,
  onOpenWork,
  onOpenCloudWork,
  onQuickAction,
  onWorkContextMenu,
  onPurchaseContextMenu,
  onNavigate,
  onOpenLibraryManager,
}: HomeViewProps) {
  const [recent, setRecent] = useState<WorkSummary[]>([]);
  const [latest, setLatest] = useState<WorkSummary[]>([]);
  const [subtitled, setSubtitled] = useState<WorkSummary[]>([]);
  const [favorites, setFavorites] = useState<WorkSummary[]>([]);
  const [randomPicks, setRandomPicks] = useState<WorkSummary[]>([]);
  const [comics, setComics] = useState<WorkSummary[]>([]);
  const [purchases, setPurchases] = useState<DlsitePurchasedWork[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [rec, lat, sub, fav, rnd, com, pur] = await Promise.all([
          api.listWorks({
            onlyRecent: true,
            sortBy: 'last_played_at',
            sortDir: 'desc',
            limit: 16,
          }),
          api.listWorks({
            sortBy: 'created_at',
            sortDir: 'desc',
            limit: 16,
          }),
          api.listWorks({
            hasSubtitles: true,
            sortBy: 'created_at',
            sortDir: 'desc',
            limit: 16,
          }),
          api.listWorks({
            minRating: 5,
            sortBy: 'created_at',
            sortDir: 'desc',
            limit: 16,
          }),
          api.listWorks({
            sortBy: 'random',
            limit: 8,
          }),
          api.listWorks({
            workType: 'comic',
            sortBy: 'created_at',
            sortDir: 'desc',
            limit: 16,
          }),
          dlsiteAccount.purchaseCount > 0
            ? api
                .dlsiteListPurchases({
                  sortBy: 'purchased_at',
                  sortDir: 'desc',
                  limit: 16,
                })
                .then((r) => r.items)
                .catch(() => [] as DlsitePurchasedWork[])
            : Promise.resolve([] as DlsitePurchasedWork[]),
        ]);
        if (cancelled) return;
        setRecent(rec.items);
        setLatest(lat.items);
        setSubtitled(sub.items);
        setFavorites(fav.items);
        setRandomPicks(rnd.items);
        setComics(com.items);
        setPurchases(pur);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshSignal, dlsiteAccount.purchaseCount]);

  const heroItems = useMemo<HeroItem[]>(() => {
    const picked: HeroItem[] = [];
    const seen = new Set<string>();

    const pushWork = (w: WorkSummary | undefined, kicker: string) => {
      if (!w || picked.length >= 6) return;
      const key = w.workCode ? `code:${w.workCode.toUpperCase()}` : `id:${w.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      picked.push({
        key,
        kicker,
        title: w.title,
        subtitle:
          w.cvs.length > 0
            ? `CV: ${w.cvs.slice(0, 2).join(' / ')}`
            : w.circleName || workTypeLabel(w.workType),
        coverUrl: w.coverUrl,
        code: w.workCode,
        work: w,
      });
    };

    const pushPurchase = (p: DlsitePurchasedWork | undefined, kicker: string) => {
      if (!p || picked.length >= 6) return;
      const key = `code:${p.workCode.toUpperCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      picked.push({
        key,
        kicker,
        title: p.title,
        subtitle: p.circleName || p.workCode,
        coverUrl: p.coverUrl || p.thumbUrl,
        code: p.workCode,
        purchase: p,
      });
    };

    pushWork(recent[0], '继续聆听');
    pushWork(subtitled[0], '同步字幕精选');
    pushPurchase(purchases[0], 'DLsite 新购');
    for (const r of randomPicks) {
      pushWork(r, '专属随机推荐');
    }
    for (const l of latest) {
      pushWork(l, '最新入库');
    }
    for (const p of purchases.slice(1)) {
      pushPurchase(p, 'DLsite 已购');
    }
    return picked;
  }, [recent, subtitled, purchases, randomPicks, latest]);

  if (loading && latest.length === 0 && purchases.length === 0) {
    return (
      <div className="empty-state">
        <p>正在整理主页画廊...</p>
      </div>
    );
  }

  if (
    rootsCount === 0 &&
    latest.length === 0 &&
    purchases.length === 0 &&
    (stats?.totalWorks ?? 0) === 0
  ) {
    return (
      <div className="empty-state">
        <h3>欢迎使用 MiruKiku 見聴</h3>
        <p>
          添加你的 DLsite 作品目录或本地音声 / 漫画 / 游戏文件夹即可自动建立媒体库画廊，或登录 DLsite 账号在线浏览已购作品。
        </p>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onOpenLibraryManager}
          >
            <FolderSync size={15} />
            添加本地目录并扫描
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate({ type: 'dlsitePurchases' })}
          >
            <Cloud size={15} />
            登录 DLsite 账号
          </button>
        </div>
      </div>
    );
  }

  const renderWorkShelfCard = (w: WorkSummary) => (
    <article
      key={`${w.isCloudOnly ? 'cloud' : 'local'}-${w.id}`}
      className="shelf-card"
      onClick={() => onOpenWork(w)}
      onContextMenu={(e) => onWorkContextMenu?.(e, w)}
    >
      <div className="shelf-cover-wrap">
        {w.coverUrl ? (
          <img
            src={w.coverUrl}
            alt={w.title}
            className="work-cover-img"
            loading="lazy"
          />
        ) : (
          <div className="work-cover-placeholder">
            <TypeGlyph type={w.workType} />
            <div className="work-cover-placeholder-code">
              {w.workCode || 'LOCAL'}
            </div>
          </div>
        )}
        <CoverBadges
          workCode={w.workCode}
          ageRating={w.ageRating}
          isCloudOnly={Boolean(w.isCloudOnly)}
          totalDurationSec={w.totalDurationSec}
          isArchive={w.isArchive}
        />
        <button
          type="button"
          className="card-quick-action"
          title={
            w.isCloudOnly
              ? '打开云端文件'
              : w.workType === 'comic'
                ? '打开阅读器'
                : '立即播放'
          }
          aria-label={`快捷打开 ${w.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onQuickAction(w);
          }}
        >
          {w.isCloudOnly ? (
            <Play size={16} fill="currentColor" />
          ) : w.workType === 'comic' ? (
            <BookOpen size={16} />
          ) : w.workType === 'game' ? (
            <Gamepad2 size={16} />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
        </button>
      </div>
      <div className="shelf-card-meta">
        <h3 className="shelf-card-title" title={w.title}>
          {w.title}
        </h3>
        <div className="shelf-card-sub">
          {w.cvs.length > 0
            ? w.cvs.slice(0, 2).join(' / ')
            : w.circleName || w.workCode || workTypeLabel(w.workType)}
        </div>
      </div>
    </article>
  );

  return (
    <div className="home-view">
      {/* Row 1: Editorial Hero Recommendations */}
      {heroItems.length > 0 && (
        <HorizontalShelf title="专属精选推荐" variant="hero">
          {heroItems.map((item) => (
            <article
              key={item.key}
              className="home-hero-card"
              onContextMenu={(e) => {
                if (item.work) onWorkContextMenu?.(e, item.work);
                else if (item.purchase) onPurchaseContextMenu?.(e, item.purchase);
              }}
              onClick={() => {
                if (item.work) {
                  onOpenWork(item.work);
                } else if (item.purchase) {
                  if (item.purchase.localWorkId) {
                    onNavigate({ type: 'dlsitePurchases' });
                    onOpenCloudWork(item.purchase.workCode);
                  } else {
                    onOpenCloudWork(item.purchase.workCode);
                  }
                } else {
                  onNavigate({ type: 'dlsitePurchases' });
                }
              }}
            >
              {item.coverUrl ? (
                <img
                  src={item.coverUrl}
                  alt={item.title}
                  className="home-hero-img"
                  loading="lazy"
                />
              ) : (
                <div className="home-hero-placeholder">
                  <span>{item.code || 'MIRUKIKU'}</span>
                </div>
              )}
              <div className="home-hero-scrim" />
              <div className="home-hero-content">
                <div className="home-hero-kicker">{item.kicker}</div>
                <h3 className="home-hero-title">{item.title}</h3>
                <div className="home-hero-sub">{item.subtitle}</div>
              </div>
              {item.work && (
                <button
                  type="button"
                  className="home-hero-play"
                  title="立即播放 / 打开"
                  aria-label={`打开 ${item.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickAction(item.work!);
                  }}
                >
                  <Play size={18} fill="currentColor" />
                </button>
              )}
            </article>
          ))}
        </HorizontalShelf>
      )}

      {/* Row 2+: Horizontal Frameless Artwork Shelves */}
      {recent.length > 0 && (
        <HorizontalShelf
          title="最近播放"
          onSeeAll={() => onNavigate({ type: 'recent' })}
        >
          {recent.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {latest.length > 0 && (
        <HorizontalShelf
          title="最新入库"
          onSeeAll={() =>
            onNavigate({ type: 'all' }, { sortBy: 'created_at' })
          }
        >
          {latest.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {purchases.length > 0 && (
        <HorizontalShelf
          title="DLsite 已购"
          onSeeAll={() => onNavigate({ type: 'dlsitePurchases' })}
        >
          {purchases.map((p) => (
            <article
              key={p.workCode}
              className="shelf-card"
              onClick={() => onOpenCloudWork(p.workCode)}
              onContextMenu={(e) => onPurchaseContextMenu?.(e, p)}
            >
              <div className="shelf-cover-wrap">
                {p.coverUrl || p.thumbUrl ? (
                  <img
                    src={p.coverUrl || p.thumbUrl || ''}
                    alt={p.title}
                    className="work-cover-img"
                    loading="lazy"
                  />
                ) : (
                  <div className="work-cover-placeholder">
                    <Cloud size={18} />
                    <div className="work-cover-placeholder-code">
                      {p.workCode}
                    </div>
                  </div>
                )}
                <CoverBadges
                  workCode={p.workCode}
                  ageRating={p.ageRating}
                  isCloudOnly={!p.localWorkId}
                  totalDurationSec={p.localDurationSec}
                  isArchive={p.localIsArchive}
                />
              </div>
              <div className="shelf-card-meta">
                <h3 className="shelf-card-title" title={p.title}>
                  {p.title}
                </h3>
                <div className="shelf-card-sub">
                  {p.circleName || p.workCode}
                </div>
              </div>
            </article>
          ))}
        </HorizontalShelf>
      )}

      {subtitled.length > 0 && (
        <HorizontalShelf
          title="含字幕音声"
          onSeeAll={() =>
            onNavigate({ type: 'all' }, { onlySubtitled: true })
          }
        >
          {subtitled.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {favorites.length > 0 && (
        <HorizontalShelf
          title="喜爱作品"
          onSeeAll={() => onNavigate({ type: 'favorites' })}
        >
          {favorites.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {comics.length > 0 && (
        <HorizontalShelf
          title="漫画 / CG / PDF"
          onSeeAll={() =>
            onNavigate({ type: 'workType', workType: 'comic' })
          }
        >
          {comics.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}
    </div>
  );
}
