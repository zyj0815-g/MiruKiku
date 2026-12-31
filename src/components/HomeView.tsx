import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderSync,
  Headphones,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { WorkCard } from './WorkCard';
import { toVirtualWorkDetail } from '../utils/purchase';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { formatDuration } from '../utils/format';
import { trackLabel } from '../hooks/album';
import { api } from '../api/bridge';
import type {
  DlsiteAccountStatus,
  DlsitePurchasedWork,
  LibraryStats,
  WorkQuery,
  WorkSummary,
} from '../types';
import type { NavSection } from './Sidebar';
interface HomeViewProps {
  stats: LibraryStats | null;
  rootsCount: number;
  dlsiteAccount: DlsiteAccountStatus;
  refreshSignal: number;
  onOpenWork: (work: WorkSummary) => void;
  onCast: (cv: string) => void;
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

function ResumeHero({
  recent,
  onOpenWork,
  onQuickAction,
}: {
  recent: WorkSummary[];
} & Pick<HomeViewProps, 'onOpenWork' | 'onQuickAction'>) {
  const player = useAudioPlayer();
  const resume = player.work ?? recent.find((w) => w.workType === 'audio');
  const selected = player.work ? player.currentTrack : null;
  const elapsed = selected ? player.currentTime : resume?.lastPositionSec || 0;
  const duration = selected
    ? player.duration
    : resume?.lastTrackDurationSec || 0;
  const trackName = selected?.name ?? resume?.lastTrackName;
  if (!resume) return null;
  return (
    <section className="resume-hero">
      {resume.coverUrl && (
        <img className="resume-backdrop" alt="" src={resume.coverUrl} />
      )}
      <button
        aria-label="查看作品详情"
        className="resume-cover"
        onClick={() => onOpenWork(resume)}
      >
        {resume.coverUrl ? (
          <img alt="" src={resume.coverUrl} />
        ) : (
          <Headphones size={44} />
        )}
      </button>
      <div className="resume-body">
        <span>
          <Headphones size={15} /> 继续聆听
        </span>
        <h2>{resume.title}</h2>
        <p>
          {[
            trackName &&
              trackLabel(trackName, selected ? player.currentIndex : undefined),
            resume.cvs.join('、') || resume.circleName,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <div>
          <button
            className="btn btn-primary"
            onClick={() =>
              selected ? player.togglePlay() : onQuickAction(resume)
            }
          >
            {selected && player.isPlaying ? (
              <>
                <Pause size={15} fill="currentColor" />
                暂停
              </>
            ) : (
              <>
                <Play size={15} fill="currentColor" />
                继续播放
              </>
            )}
          </button>
          <button className="btn" onClick={() => onOpenWork(resume)}>
            作品详情
          </button>
        </div>
        {duration > 0 && (
          <span>
            <progress max={duration} value={elapsed} />
            本轨剩余 {formatDuration(Math.max(0, duration - elapsed))}
          </span>
        )}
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
  onCast,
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

  const [failure, setFailure] = useState('');
  const [retry, setRetry] = useState(0);
  const [shuffleBusy, setShuffleBusy] = useState(false);
  const cast = new Map<string, number>();
  for (const work of recent) {
    if (work.workType !== 'audio') continue;
    for (const cv of work.cvs) cast.set(cv, (cast.get(cv) ?? 0) + 1);
  }
  const frequentCast = [...cast]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const recommended = [...latest, ...randomPicks].filter(
    (w, i, all) =>
      all.findIndex((x) => x.id === w.id) === i &&
      !favorites.some((f) => f.id === w.id) &&
      favorites.some(
        (f) =>
          f.cvs.some((cv) => w.cvs.includes(cv)) ||
          f.tags.some((tag) => w.tags.includes(tag)),
      ),
  );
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
            onlyFavorites: true,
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
        setFailure('');
      } catch (e) {
        if (!cancelled) setFailure(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshSignal, dlsiteAccount.purchaseCount, retry]);

  if (failure)
    return (
      <div className="empty-state" role="alert">
        <p>{failure}</p>
        <button className="btn" onClick={() => setRetry((n) => n + 1)}>
          重试
        </button>
      </div>
    );
  if (loading && latest.length === 0 && purchases.length === 0) {
    return (
      <div className="empty-state" role="status">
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
          添加你的 DLsite 作品目录或本地音声 / 漫画 /
          游戏文件夹即可自动建立媒体库画廊，或登录 DLsite 账号在线浏览已购作品。
        </p>
        <div
          style={{
            display: 'flex',
            gap: '10px',
            flexWrap: 'wrap',
            marginTop: '8px',
          }}
        >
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
    <WorkCard
      key={w.id}
      work={w}
      viewMode="grid"
      onOpen={onOpenWork}
      onQuickAction={onQuickAction}
      onContextMenu={onWorkContextMenu}
    />
  );
  return (
    <div className="home-view">
      <ResumeHero
        recent={recent}
        onOpenWork={onOpenWork}
        onQuickAction={onQuickAction}
      />

      {/* Row 2+: Horizontal Frameless Artwork Shelves */}
      {recent.length > 0 && (
        <HorizontalShelf
          title="最近播放"
          onSeeAll={() => onNavigate({ type: 'recent' })}
        >
          {recent.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {frequentCast.length > 0 && (
        <section className="library-filters">
          <strong>常听声优</strong>
          {frequentCast.map(([cv]) => (
            <button key={cv} className="btn" onClick={() => onCast(cv)}>
              {cv}
            </button>
          ))}
        </section>
      )}

      {latest.length > 0 && (
        <HorizontalShelf
          title="最新入库"
          onSeeAll={() => onNavigate({ type: 'all' }, { sortBy: 'created_at' })}
        >
          {latest.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}
      {recommended.length > 0 && (
        <HorizontalShelf title="为你推荐">
          {recommended.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}
      {purchases.length > 0 && (
        <HorizontalShelf
          title="DLsite 已购"
          onSeeAll={() => onNavigate({ type: 'dlsitePurchases' })}
        >
          {purchases.map((p) => (
            <WorkCard
              key={p.workCode}
              viewMode="grid"
              work={{
                ...toVirtualWorkDetail(p, []),
                id: p.localWorkId || 0,
                isCloudOnly: !p.localWorkId,
                isDownloaded: !!p.localWorkId,
                totalDurationSec: p.localDurationSec || 0,
              }}
              onOpen={() => onOpenCloudWork(p.workCode)}
              onContextMenu={(e) => onPurchaseContextMenu?.(e, p)}
              onQuickAction={(w) => onQuickAction(w)}
            />
          ))}
        </HorizontalShelf>
      )}
      {subtitled.length > 0 && (
        <HorizontalShelf
          title="含字幕音声"
          onSeeAll={() => onNavigate({ type: 'all' }, { onlySubtitled: true })}
        >
          {subtitled.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {favorites.length > 0 && (
        <HorizontalShelf
          title="我的喜爱"
          onSeeAll={() => onNavigate({ type: 'favorites' })}
        >
          {favorites.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}

      {comics.length > 0 && (
        <HorizontalShelf
          title="漫画 / CG / PDF"
          onSeeAll={() => onNavigate({ type: 'workType', workType: 'comic' })}
        >
          {comics.map(renderWorkShelfCard)}
        </HorizontalShelf>
      )}
      {randomPicks.length > 0 && (
        <div className="discover">
          <HorizontalShelf title="随机发现">
            {randomPicks.map(renderWorkShelfCard)}
          </HorizontalShelf>
          <button
            className="btn btn-ghost"
            disabled={shuffleBusy}
            onClick={async () => {
              setShuffleBusy(true);
              try {
                setRandomPicks(
                  (
                    await api.listWorks({
                      sortBy: 'random',
                      randomSeed: Date.now(),
                      limit: 8,
                    })
                  ).items,
                );
              } catch (e) {
                setFailure(String(e));
              } finally {
                setShuffleBusy(false);
              }
            }}
          >
            <RefreshCw size={14} />
            换一批
          </button>
        </div>
      )}
    </div>
  );
}
