import { FolderSync } from 'lucide-react';
import { WorkCard } from '../components/WorkCard';
import type { WorkSummary } from '../types';

interface WorksViewProps {
  works: WorkSummary[];
  isFavorites: boolean;
  hasRoots: boolean;
  hasExtraFilters: boolean;
  loading: boolean;
  viewMode: 'grid' | 'list';
  onOpenMediaSettings: () => void;
  onClearFilters: () => void;
  onOpen: (work: WorkSummary) => void;
  onQuickAction: (work: WorkSummary) => void;
  onContextMenu: (event: React.MouseEvent, work: WorkSummary) => void;
}

export function WorksView({
  works,
  isFavorites,
  hasRoots,
  hasExtraFilters,
  loading,
  viewMode,
  onOpenMediaSettings,
  onClearFilters,
  onOpen,
  onQuickAction,
  onContextMenu,
}: WorksViewProps) {
  if (!works.length && loading) {
    return (
      <div className="empty-state">
        <p>正在加载媒体库...</p>
      </div>
    );
  }
  if (!works.length) {
    return (
      <div className="empty-state">
        <h3>
          {isFavorites
            ? '还没有收藏喜爱作品'
            : !hasRoots
              ? '欢迎使用 MiruKiku 見聴'
              : '当前筛选条件下没有找到作品'}
        </h3>
        <p>
          {isFavorites
            ? '在作品详情页评为 5 星，或在全屏沉浸播放页点击「★」即可置顶到这里。'
            : !hasRoots
              ? '添加你的 DLsite 作品目录或本地音声 / 漫画 / 游戏文件夹即可自动索引。支持免解压直读 ZIP / CBZ / 7z 压缩包，以及按 RJ / BJ / VJ 编号获取 DLsite 资料。'
              : '尝试清空搜索关键词、调整多维筛选条件，或前往「设置 → 媒体管理」重新扫描。'}
        </p>
        <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
          {!isFavorites && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenMediaSettings}
            >
              <FolderSync size={15} />
              添加本地目录并扫描
            </button>
          )}
          {hasExtraFilters && (
            <button type="button" className="btn" onClick={onClearFilters}>
              清除当前筛选
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className={viewMode === 'grid' ? 'work-grid' : 'work-list'}>
      {works.map((work) => (
        <WorkCard
          key={`${work.isCloudOnly ? 'cloud' : 'local'}-${work.id}`}
          work={work}
          viewMode={viewMode}
          onOpen={onOpen}
          onQuickAction={onQuickAction}
          onContextMenu={onContextMenu}
        />
      ))}
    </div>
  );
}
