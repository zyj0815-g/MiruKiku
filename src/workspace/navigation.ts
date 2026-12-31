import type { Collection } from '../types';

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

export function getNavKey(nav: NavSection): string {
  switch (nav.type) {
    case 'workType':
      return `workType:${nav.workType}`;
    case 'collection':
      return `collection:${nav.collectionId}`;
    case 'facet':
      return `facet:${nav.facet}`;
    default:
      return nav.type;
  }
}

export function getNavOrderIndex(
  nav: NavSection,
  collections: Collection[],
): number {
  switch (nav.type) {
    case 'search':
      return 0;
    case 'home':
      return 1;
    case 'dlsitePurchases':
      return 2;
    case 'all':
      return 3;
    case 'favorites':
      return 4;
    case 'collection': {
      const idx = collections.findIndex((c) => c.id === nav.collectionId);
      return 5 + Math.max(0, idx);
    }
    case 'recent':
      return 100;
    case 'workType':
      return nav.workType === 'audio'
        ? 101
        : nav.workType === 'comic'
          ? 102
          : 103;
    case 'facet':
      return nav.facet === 'cv' ? 104 : nav.facet === 'circle' ? 105 : 106;
  }
}

export function isWorksNav(nav: NavSection): boolean {
  return (
    nav.type !== 'home' &&
    nav.type !== 'search' &&
    nav.type !== 'facet' &&
    nav.type !== 'dlsitePurchases'
  );
}

export function sectionTitle(
  nav: NavSection,
  collections: Collection[],
): string {
  if (nav.type === 'home') return '主页';
  if (nav.type === 'search') return '搜索';
  if (nav.type === 'favorites') return '喜爱作品';
  if (nav.type === 'dlsitePurchases') return 'DLsite 已购';
  if (nav.type === 'facet') {
    if (nav.facet === 'cv') return '声优索引';
    if (nav.facet === 'circle') return '社团 / 制作方';
    return '标签分类';
  }
  if (nav.type === 'recent') return '最近播放';
  if (nav.type === 'workType') {
    if (nav.workType === 'audio') return '音声 / ASMR';
    if (nav.workType === 'comic') return '漫画 / CG / PDF';
    return '游戏 / 综合归档';
  }
  if (nav.type === 'collection') {
    return collections.find((c) => c.id === nav.collectionId)?.name || '收藏夹';
  }
  return '全部作品';
}
