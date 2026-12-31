import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/bridge';
import type {
  Collection,
  FacetItem,
  LibraryRoot,
  LibraryStats,
  WorkDetail,
  WorkQuery,
  WorkSummary,
} from '../types';
import { getNavKey, isWorksNav, type NavSection } from './navigation';
import type { Notify } from './useToasts';

export function useLibraryData(
  nav: NavSection,
  workQuery: WorkQuery,
  playingTrackKey: string | null,
  pushToast: Notify,
) {
  const currentNavKey = getNavKey(nav);
  const showLibrary = isWorksNav(nav);
  const [selectedWorkId, setSelectedWorkId] = useState<number | null>(null);
  const [selectedWork, setSelectedWork] = useState<WorkDetail | null>(null);
  const [homeRefreshSignal, setHomeRefreshSignal] = useState(0);
  const [works, setWorks] = useState<WorkSummary[]>([]);
  const [totalWorks, setTotalWorks] = useState(0);
  const [favoritesCount, setFavoritesCount] = useState<number>(0);
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [cvs, setCvs] = useState<FacetItem[]>([]);
  const [circles, setCircles] = useState<FacetItem[]>([]);
  const [tags, setTags] = useState<FacetItem[]>([]);
  const listRequest = useRef<symbol | null>(null);
  const [loadedWorksKey, setLoadedWorksKey] = useState<string>('');
  const [showDelayedLoading, setShowDelayedLoading] = useState(false);
  const detailRequest = useRef<symbol | null>(null);

  const bumpHome = useCallback(() => {
    setHomeRefreshSignal((n) => n + 1);
  }, []);

  const refreshMetadataShell = useCallback(async () => {
    try {
      const [r, c, st, cvList, ciList, tgList, favResp] = await Promise.all([
        api.listLibraryRoots(),
        api.listCollections(),
        api.getLibraryStats(),
        api.listCvs(),
        api.listCircles(),
        api.listTags(),
        api
          .listWorks({ minRating: 5, limit: 1 })
          .catch(() => ({ items: [], total: 0 })),
      ]);
      setRoots(r);
      setCollections(c);
      setStats(st);
      setCvs(cvList);
      setCircles(ciList);
      setTags(tgList);
      setFavoritesCount(favResp.total);
    } catch (e) {
      pushToast(`加载媒体库元数据失败：${String(e)}`, 'error');
    }
  }, [pushToast]);

  const refreshWorks = useCallback(async () => {
    const request = Symbol();
    listRequest.current = request;
    const delay = window.setTimeout(() => {
      if (listRequest.current === request) setShowDelayedLoading(true);
    }, 180);
    try {
      const resp = await api.listWorks(workQuery);
      if (request !== listRequest.current) return;
      setWorks(resp.items);
      setTotalWorks(resp.total);
      setLoadedWorksKey(currentNavKey);
    } catch (e) {
      if (request !== listRequest.current) return;
      setLoadedWorksKey(currentNavKey);
      pushToast(`加载作品列表失败：${String(e)}`, 'error');
    } finally {
      window.clearTimeout(delay);
      if (request === listRequest.current) setShowDelayedLoading(false);
    }
  }, [workQuery, currentNavKey, pushToast]);

  const refreshSelectedWork = useCallback(async () => {
    if (selectedWorkId === null) return;
    const request = Symbol();
    detailRequest.current = request;
    try {
      const detail = await api.getWorkDetail(selectedWorkId);
      if (request === detailRequest.current) setSelectedWork(detail);
    } catch (e) {
      if (request !== detailRequest.current) return;
      pushToast(`加载作品详情失败：${String(e)}`, 'error');
      setSelectedWorkId(null);
      setSelectedWork(null);
    }
  }, [selectedWorkId, pushToast]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      refreshMetadataShell(),
      refreshWorks(),
      refreshSelectedWork(),
    ]);
    bumpHome();
  }, [refreshMetadataShell, refreshWorks, refreshSelectedWork, bumpHome]);

  useEffect(() => {
    void refreshMetadataShell();
  }, [refreshMetadataShell]);

  useEffect(() => {
    if (showLibrary && selectedWorkId === null) void refreshWorks();
    return () => {
      listRequest.current = null;
    };
  }, [showLibrary, selectedWorkId, refreshWorks]);

  useEffect(() => {
    if (selectedWorkId !== null) void refreshSelectedWork();
    return () => {
      detailRequest.current = null;
    };
  }, [selectedWorkId, refreshSelectedWork]);

  useEffect(() => {
    if (playingTrackKey) {
      const id = window.setTimeout(() => {
        void refreshWorks();
        bumpHome();
      }, 450);
      return () => window.clearTimeout(id);
    }
  }, [playingTrackKey, refreshWorks, bumpHome]);

  return {
    selectedWork: selectedWork?.id === selectedWorkId ? selectedWork : null,
    setSelectedWork,
    selectedWorkId,
    setSelectedWorkId,
    homeRefreshSignal,
    bumpHome,
    works,
    totalWorks,
    favoritesCount,
    roots,
    collections,
    stats,
    cvs,
    circles,
    tags,
    waitingForRoute:
      showLibrary && !selectedWork && loadedWorksKey !== currentNavKey,
    showDelayedLoading,
    refreshAll,
    refreshWorks,
    refreshMetadataShell,
    refreshSelectedWork,
  };
}
