import { useCallback, useMemo, useState } from 'react';
import { api } from './api/bridge';
import { AudioPlayerBar } from './components/AudioPlayerBar';
import {
  ComicReaderModal,
  type ReaderSession,
} from './components/ComicReaderModal';
import { ContextMenuProvider } from './components/ContextMenu';
import { DlsitePurchasesView } from './components/DlsitePurchasesView';
import { FacetBrowserView } from './components/FacetBrowserView';
import { HomeView } from './components/HomeView';
import { LyricsDrawer } from './components/LyricsDrawer';
import { MetadataEditorModal } from './components/MetadataEditorModal';
import { SearchView } from './components/SearchView';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TextViewerModal } from './components/TextViewerModal';
import { WindowControls } from './components/WindowControls';
import { WorkDetailView } from './components/WorkDetailView';
import { AudioPlayerProvider, useAudioPlayer } from './hooks/useAudioPlayer';
import type { MediaEntry, TextPreview, WorkDetail, WorkSummary } from './types';
import { getTrackKey } from './utils/trackKey';
import { defaultFilters } from './workspace/libraryQuery';
import { sectionTitle, type NavSection } from './workspace/navigation';
import {
  RenameWorkDialog,
  type RenameTarget,
} from './workspace/RenameWorkDialog';
import { useDesktopControls } from './workspace/useDesktopControls';
import { useDlsiteEvents } from './workspace/useDlsiteEvents';
import { useLibraryData } from './workspace/useLibraryData';
import { useLibraryFilters } from './workspace/useLibraryFilters';
import { usePreferences } from './workspace/usePreferences';
import { useQuickPlayback } from './workspace/useQuickPlayback';
import { useRouteMotion } from './workspace/useRouteMotion';
import { useToasts } from './workspace/useToasts';
import { useWorkMenus } from './workspace/useWorkMenus';
import { WorkspaceHeader } from './workspace/WorkspaceHeader';
import { WorksView } from './workspace/WorksView';

function MiruKikuWorkspace() {
  const player = useAudioPlayer();
  const playingTrackKey = getTrackKey(player.currentTrack);
  const { toasts, pushToast } = useToasts();
  const { settings, saveSettings, handleToggleTheme } = usePreferences();
  const [nav, setNav] = useState<NavSection>({ type: 'home' });
  const [focusCloudWorkCode, setFocusCloudWorkCode] = useState<string | null>(
    null,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [dedicatedSearchQuery, setDedicatedSearchQuery] = useState('');
  const [dlsiteSearch, setDlsiteSearch] = useState('');
  const [facetSearch, setFacetSearch] = useState('');
  const controls = useLibraryFilters(nav);
  const {
    selectedWork,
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
    waitingForRoute,
    showDelayedLoading,
    refreshAll,
    refreshWorks,
    refreshMetadataShell,
    refreshSelectedWork,
  } = useLibraryData(nav, controls.workQuery, playingTrackKey, pushToast);
  const {
    metadataProgress,
    dlsiteAccount,
    setDlsiteAccount,
    dlsiteDownloads,
    onDownloadStarted,
    handleStartMetadataFetch,
    handleCancelMetadataFetch,
  } = useDlsiteEvents(refreshAll, pushToast);
  const { contentScrollRef, targetRouteKey, viewMotion } = useRouteMotion(
    nav,
    collections,
    selectedWork,
  );

  // Modals & Overlays
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'appearance' | 'media' | 'shortcuts'
  >('general');
  const [renamingTarget, setRenamingTarget] = useState<RenameTarget | null>(
    null,
  );
  const [editingWork, setEditingWork] = useState<WorkDetail | null>(null);
  const [readerSession, setReaderSession] = useState<ReaderSession | null>(
    null,
  );
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);

  const openSettings = useCallback(
    (tab: 'general' | 'appearance' | 'media' | 'shortcuts' = 'general') => {
      setSettingsInitialTab(tab);
      setSettingsOpen(true);
    },
    [],
  );

  const closeDetail = useCallback(() => {
    setSelectedWorkId(null);
    setSelectedWork(null);
  }, [setSelectedWork, setSelectedWorkId]);

  const navigate = useCallback(
    (next: NavSection) => {
      closeDetail();
      setNav(next);
    },
    [closeDetail],
  );

  const handleOpenCloudWork = useCallback(
    (workCode: string) => {
      setFocusCloudWorkCode(workCode);
      navigate({ type: 'dlsitePurchases' });
    },
    [navigate],
  );

  const handleOpenWork = useCallback(
    (work: WorkSummary) => {
      if (work.isCloudOnly && work.workCode) handleOpenCloudWork(work.workCode);
      else setSelectedWorkId(work.id);
    },
    [handleOpenCloudWork, setSelectedWorkId],
  );

  const { handleQuickAction, handleResumeLastAudio } = useQuickPlayback(
    handleOpenWork,
    setReaderSession,
    pushToast,
  );

  const onOpenLocalWork = (id: number) => {
    setNav({ type: 'all' });
    setSelectedWorkId(id);
  };
  const onUpdated = (work: WorkDetail) => {
    setSelectedWork((current) => (current?.id === work.id ? work : current));
    player.updateWork(work);
  };
  const refreshAfterEdit = (work: WorkDetail) => {
    onUpdated(work);
    void refreshWorks();
    void refreshMetadataShell();
    bumpHome();
  };
  const { handleWorkContextMenu, handlePurchaseContextMenu } = useWorkMenus({
    collections,
    downloadDir: settings.downloadDir,
    handleQuickAction,
    handleOpenWork,
    handleOpenCloudWork,
    onOpenLocalWork,
    onUpdated,
    onDownloadStarted,
    onDeleted: (id) => {
      if (selectedWorkId === id) closeDetail();
    },
    openRenameDialog: setRenamingTarget,
    refreshAll,
    pushToast,
  });

  const toggleSidebar = () => setSidebarCollapsed((v) => !v);
  useDesktopControls({
    shortcuts: settings.shortcuts,
    anyModalOpen: Boolean(
      settingsOpen ||
      editingWork ||
      renamingTarget ||
      readerSession ||
      textPreview,
    ),
    onResume: handleResumeLastAudio,
    onOpenSettings: openSettings,
    onFocusSearch: () => navigate({ type: 'search' }),
    onToggleSidebar: toggleSidebar,
    pushToast,
  });

  const handleFilterByFacet = (
    facet: 'cv' | 'circle' | 'tag',
    value: string,
  ) => {
    navigate({ type: 'all' });
    controls.patchFilters({
      activeCv: facet === 'cv' ? value : null,
      activeCircle: facet === 'circle' ? value : null,
      activeTag: facet === 'tag' ? value : null,
    });
  };

  const onOpenImageReader = (
    work: WorkDetail,
    images: MediaEntry[],
    startIndex: number,
  ) => setReaderSession({ mode: 'images', work, images, startIndex });
  const onOpenPdfReader = (work: WorkDetail, pdfEntry: MediaEntry) =>
    setReaderSession({ mode: 'pdf', work, pdfEntry });

  const handleOpenTextViewer = async (entry: MediaEntry) => {
    try {
      const preview = await api.readTextFile(entry.id);
      setTextPreview(preview);
    } catch (e) {
      pushToast(`无法读取文本：${String(e)}`, 'error');
    }
  };

  const handleCreateCollection = async (name: string) => {
    const palette = ['#0071e3', '#c83226', '#7c3aed', '#0f7b3f', '#e59300'];
    const color = palette[collections.length % palette.length];
    try {
      await api.createCollection(name, '', color);
      await refreshMetadataShell();
      pushToast(`已创建收藏夹「${name}」`, 'success');
    } catch (e) {
      pushToast(String(e), 'error');
    }
  };

  const handleDeleteCollection = async (id: number) => {
    try {
      await api.deleteCollection(id);
      if (nav.type === 'collection' && nav.collectionId === id) {
        setNav({ type: 'home' });
      }
      await refreshMetadataShell();
      pushToast('已删除收藏夹', 'info');
    } catch (e) {
      pushToast(String(e), 'error');
    }
  };

  const headingCount = useMemo(() => {
    if (selectedWork) return null;
    if (nav.type === 'home' || nav.type === 'search') return null;
    if (nav.type === 'dlsitePurchases') return dlsiteAccount.purchaseCount;
    if (nav.type === 'facet') {
      return nav.facet === 'cv'
        ? cvs.length
        : nav.facet === 'circle'
          ? circles.length
          : tags.length;
    }
    return totalWorks;
  }, [
    selectedWork,
    nav,
    dlsiteAccount.purchaseCount,
    cvs.length,
    circles.length,
    tags.length,
    totalWorks,
  ]);

  const activeSearchValue =
    nav.type === 'dlsitePurchases'
      ? dlsiteSearch
      : nav.type === 'facet'
        ? facetSearch
        : controls.search;

  const handleSearchChange = (value: string) => {
    if (nav.type === 'dlsitePurchases') setDlsiteSearch(value);
    else if (nav.type === 'facet') setFacetSearch(value);
    else controls.setSearch(value);
  };

  return (
    <div
      className={`app-shell has-capsule ${
        sidebarCollapsed ? 'sidebar-collapsed' : ''
      }`}
    >
      <WindowControls
        darkOverlay={player.drawerOpen || Boolean(readerSession)}
      />

      <Sidebar
        active={nav}
        stats={stats}
        collections={collections}
        dlsiteAccount={dlsiteAccount}
        theme={settings.theme}
        favoritesCount={favoritesCount}
        metadataProgress={metadataProgress}
        collapsed={sidebarCollapsed}
        onNavigate={navigate}
        onToggleCollapse={toggleSidebar}
        onOpenMediaSettings={() => openSettings('media')}
        onOpenSettings={() => openSettings('general')}
        onToggleTheme={() => void handleToggleTheme()}
        onCreateCollection={handleCreateCollection}
        onDeleteCollection={handleDeleteCollection}
      />

      <main className="main-pane">
        <WorkspaceHeader
          nav={nav}
          selectedWork={selectedWork}
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          sectionHeading={sectionTitle(nav, collections)}
          headingCount={headingCount}
          activeSearchValue={activeSearchValue}
          onSearchChange={handleSearchChange}
          controls={controls}
          refreshWorks={refreshWorks}
        />
        {/* Main Scrollable Canvas */}
        <div ref={contentScrollRef} className="content-scroll">
          {waitingForRoute ? (
            showDelayedLoading ? (
              <div className="empty-state">
                <p>正在加载媒体库...</p>
              </div>
            ) : null
          ) : (
            <div
              key={targetRouteKey}
              className={`view-stage motion-${viewMotion}`}
            >
              {selectedWork ? (
                <WorkDetailView
                  key={selectedWork.id}
                  work={selectedWork}
                  collections={collections}
                  playingFileId={player.currentTrack?.id ?? null}
                  onBack={closeDetail}
                  onRefreshWork={refreshAll}
                  onWorkUpdated={refreshAfterEdit}
                  onWorkDeleted={() => {
                    closeDetail();
                    void refreshAll();
                  }}
                  onFilterByFacet={handleFilterByFacet}
                  onPlayAudio={player.playTrack}
                  onOpenImageReader={onOpenImageReader}
                  onOpenPdfReader={onOpenPdfReader}
                  onOpenTextViewer={handleOpenTextViewer}
                  onEditMetadata={() => setEditingWork(selectedWork)}
                  onToast={pushToast}
                />
              ) : nav.type === 'home' ? (
                <HomeView
                  stats={stats}
                  rootsCount={roots.length}
                  dlsiteAccount={dlsiteAccount}
                  refreshSignal={homeRefreshSignal}
                  onOpenWork={handleOpenWork}
                  onOpenCloudWork={handleOpenCloudWork}
                  onQuickAction={handleQuickAction}
                  onWorkContextMenu={handleWorkContextMenu}
                  onPurchaseContextMenu={handlePurchaseContextMenu}
                  onNavigate={(next, extra) => {
                    if (extra?.onlySubtitled) {
                      controls.patchFilters({
                        ...defaultFilters,
                        onlySubtitled: true,
                      });
                    } else if (extra?.sortBy) {
                      controls.setSortBy(extra.sortBy);
                    }
                    navigate(next);
                  }}
                  onOpenLibraryManager={() => openSettings('media')}
                />
              ) : nav.type === 'search' ? (
                <SearchView
                  initialQuery={dedicatedSearchQuery}
                  onQueryChange={setDedicatedSearchQuery}
                  cvs={cvs}
                  circles={circles}
                  tags={tags}
                  dlsiteAccount={dlsiteAccount}
                  onOpenWork={handleOpenWork}
                  onQuickAction={handleQuickAction}
                  onWorkContextMenu={handleWorkContextMenu}
                  onFilterByFacet={handleFilterByFacet}
                  onNavigate={navigate}
                  onOpenDlsitePurchasesWithSearch={(q) => {
                    setDlsiteSearch(q);
                    navigate({ type: 'dlsitePurchases' });
                  }}
                />
              ) : nav.type === 'dlsitePurchases' ? (
                <DlsitePurchasesView
                  search={dlsiteSearch}
                  account={dlsiteAccount}
                  settings={settings}
                  downloads={dlsiteDownloads}
                  playingTrackKey={playingTrackKey}
                  focusWorkCode={focusCloudWorkCode}
                  refreshSignal={homeRefreshSignal}
                  onConsumeFocusWorkCode={() => setFocusCloudWorkCode(null)}
                  onLibraryChanged={refreshAll}
                  onAccountChange={(nextAcc) => {
                    setDlsiteAccount(nextAcc);
                    bumpHome();
                  }}
                  onSettingsChange={saveSettings}
                  onOpenLocalWork={onOpenLocalWork}
                  onPlayAudio={player.playTrack}
                  onOpenImageReader={onOpenImageReader}
                  onOpenPdfReader={onOpenPdfReader}
                  onOpenTextViewer={setTextPreview}
                  onDownloadStarted={onDownloadStarted}
                  onToast={pushToast}
                />
              ) : nav.type === 'facet' ? (
                <FacetBrowserView
                  facetType={nav.facet}
                  search={facetSearch}
                  items={
                    nav.facet === 'cv'
                      ? cvs
                      : nav.facet === 'circle'
                        ? circles
                        : tags
                  }
                  onSelect={(value) => handleFilterByFacet(nav.facet, value)}
                />
              ) : (
                <WorksView
                  works={works}
                  isFavorites={nav.type === 'favorites'}
                  hasRoots={roots.length > 0}
                  hasExtraFilters={controls.activeKeys.length > 0}
                  loading={showDelayedLoading}
                  viewMode={controls.viewMode}
                  onOpenMediaSettings={() => openSettings('media')}
                  onClearFilters={controls.clearFilters}
                  onOpen={handleOpenWork}
                  onQuickAction={handleQuickAction}
                  onContextMenu={handleWorkContextMenu}
                />
              )}
            </div>
          )}
        </div>
      </main>

      <LyricsDrawer onWorkUpdated={refreshAfterEdit} onToast={pushToast} />
      <AudioPlayerBar onIdlePlay={() => void handleResumeLastAudio()} />

      {/* Modals */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          roots={roots}
          dlsiteAccount={dlsiteAccount}
          metadataProgress={metadataProgress}
          initialTab={settingsInitialTab}
          onSave={async (next) => {
            await saveSettings(next);
            pushToast('偏好设置已保存', 'success');
          }}
          onClearCache={api.clearVfsCache}
          onRefreshAll={refreshAll}
          onToast={pushToast}
          onNavigateToDlsite={() => {
            setSettingsOpen(false);
            navigate({ type: 'dlsitePurchases' });
          }}
          onStartMetadataFetch={handleStartMetadataFetch}
          onCancelMetadataFetch={handleCancelMetadataFetch}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {renamingTarget && (
        <RenameWorkDialog
          target={renamingTarget}
          onClose={() => setRenamingTarget(null)}
          onUpdated={onUpdated}
          refreshAll={refreshAll}
          pushToast={pushToast}
        />
      )}

      {editingWork && (
        <MetadataEditorModal
          work={editingWork}
          onSaved={refreshAfterEdit}
          onToast={pushToast}
          onClose={() => setEditingWork(null)}
        />
      )}

      {readerSession && (
        <ComicReaderModal
          session={readerSession}
          onClose={() => {
            setReaderSession(null);
            void refreshSelectedWork();
          }}
        />
      )}

      {textPreview && (
        <TextViewerModal
          preview={textPreview}
          onClose={() => setTextPreview(null)}
        />
      )}

      {/* Toast Stack */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ContextMenuProvider>
      <AudioPlayerProvider>
        <MiruKikuWorkspace />
      </AudioPlayerProvider>
    </ContextMenuProvider>
  );
}
