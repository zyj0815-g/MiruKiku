import { useEffect, useRef, useState } from 'react';
import type { Collection, WorkDetail } from '../types';
import { getNavKey, getNavOrderIndex, type NavSection } from './navigation';

type ViewMotion = 'down' | 'up' | 'forward' | 'back' | 'fade';

export function useRouteMotion(
  nav: NavSection,
  collections: Collection[],
  selectedWork: WorkDetail | null,
) {
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const currentNavKey = getNavKey(nav);
  const currentNavOrder = getNavOrderIndex(nav, collections);
  const isDetailView = Boolean(selectedWork);
  const targetRouteKey = selectedWork
    ? `detail:${selectedWork.id}`
    : currentNavKey;

  const [routeMotion, setRouteMotion] = useState<{
    key: string;
    isDetail: boolean;
    order: number;
    motion: ViewMotion;
  }>({
    key: targetRouteKey,
    isDetail: isDetailView,
    order: currentNavOrder,
    motion: 'fade',
  });

  if (routeMotion.key !== targetRouteKey) {
    let nextMotion: ViewMotion = 'fade';
    if (!routeMotion.isDetail && isDetailView) {
      nextMotion = 'forward';
    } else if (routeMotion.isDetail && !isDetailView) {
      nextMotion = 'back';
    } else if (currentNavOrder > routeMotion.order) {
      nextMotion = 'down';
    } else if (currentNavOrder < routeMotion.order) {
      nextMotion = 'up';
    }
    setRouteMotion({
      key: targetRouteKey,
      isDetail: isDetailView,
      order: currentNavOrder,
      motion: nextMotion,
    });
  }
  const viewMotion = routeMotion.motion;

  useEffect(() => {
    if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0;
    }
  }, [targetRouteKey]);
  return { contentScrollRef, targetRouteKey, viewMotion };
}
