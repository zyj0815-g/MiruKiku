import type {
  AgeRating,
  DownloadTaskState,
  FileTreeNode,
  MediaEntry,
  ProgressStatus,
  WorkType,
} from '../types';

export const loopLabels = {list:'列表循环',single:'单曲循环',sequential:'顺序播放'};
export const running = (task: DownloadTaskState) => !['completed','failed','cancelled'].includes(task.status);
export function imageResumeIndex(images: MediaEntry[], lastTrackId: number | null) {
  return Math.max(0, images.findIndex((image) => image.id === lastTrackId));
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function workTypeLabel(wt: WorkType | string): string {
  switch (wt) {
    case 'audio':
      return '音声 / ASMR';
    case 'comic':
      return '漫画 / CG';
    case 'game':
      return '游戏 / 归档';
    case 'mixed':
      return '综合作品';
    default:
      return wt;
  }
}

export function progressStatusLabel(status: ProgressStatus | string): string {
  switch (status) {
    case 'unplayed':
      return '未开始';
    case 'in_progress':
      return '进行中';
    case 'completed':
      return '已完成';
    case 'on_hold':
      return '搁置中';
    case 'wishlist':
      return '想听 / 收藏';
    default:
      return status;
  }
}

export function ageRatingLabel(age: AgeRating | string): string {
  switch (age) {
    case 'all':
      return '全年龄';
    case 'r15':
      return 'R-15';
    case 'r18':
      return 'R-18';
    default:
      return '未分级';
  }
}

export function dlsiteWorkUrl(code: string): string {
  const upper = code.trim().toUpperCase();
  if (upper.startsWith('BJ')) {
    return `https://www.dlsite.com/books/work/=/product_id/${upper}.html`;
  }
  if (upper.startsWith('VJ')) {
    return `https://www.dlsite.com/pro/work/=/product_id/${upper}.html`;
  }
  return `https://www.dlsite.com/maniax/work/=/product_id/${upper}.html`;
}

export function buildFileTree(files: MediaEntry[]): FileTreeNode[] {
  const map = new Map<string, FileTreeNode>();
  const roots: FileTreeNode[] = [];

  for (const f of files) {
    const node: FileTreeNode = {
      entry: f,
      name: f.name,
      virtualPath: f.virtualPath,
      isDir: f.isDir,
      isArchiveContainer: f.isArchiveContainer,
      children: [],
    };
    map.set(f.virtualPath, node);
  }

  for (const f of files) {
    const node = map.get(f.virtualPath)!;
    if (!f.parentPath) {
      roots.push(node);
    } else {
      const parent = map.get(f.parentPath);
      if (parent) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }
  }

  return roots;
}

export function getSiblingEntriesByKind(
  files: MediaEntry[],
  target: MediaEntry,
  kind: MediaEntry['kind'],
): MediaEntry[] {
  const siblings = files.filter(
    (f) => !f.isDir && f.kind === kind && f.parentPath === target.parentPath,
  );
  if (siblings.length > 0) return siblings;
  return files.filter((f) => !f.isDir && f.kind === kind);
}
