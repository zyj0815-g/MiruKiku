export type WorkType = 'audio' | 'comic' | 'game' | 'mixed';
export type SourceType = 'dlsite' | 'local';
export type AgeRating = 'all' | 'r15' | 'r18' | 'unknown';
export type ProgressStatus =
  | 'unplayed'
  | 'in_progress'
  | 'completed'
  | 'on_hold'
  | 'wishlist';

export type MediaKind =
  | 'dir'
  | 'archive'
  | 'audio'
  | 'image'
  | 'pdf'
  | 'subtitle'
  | 'text'
  | 'executable'
  | 'other';

export interface LibraryRoot {
  id: number;
  path: string;
  name: string;
  workCount: number;
  lastScannedAt: string | null;
  createdAt: string;
}

export interface WorkSummary {
  id: number;
  rootId: number;
  workCode: string | null;
  sourceType: SourceType;
  title: string;
  originalTitle: string | null;
  workType: WorkType;
  dlsiteWorkType: string | null;
  circleName: string | null;
  circleId: string | null;
  seriesName: string | null;
  ageRating: AgeRating;
  releaseDate: string | null;
  coverUrl: string | null;
  sourcePath: string;
  isArchive: boolean;
  archiveFormat: string | null;
  hasSubtitles: boolean;
  audioCount: number;
  imageCount: number;
  pdfCount: number;
  gameExeCount: number;
  totalDurationSec: number;
  totalSizeBytes: number;
  dlsiteRating: number | null;
  dlsiteReviewCount: number;
  userRating: number;
  progressStatus: ProgressStatus;
  playCount: number;
  lastPlayedAt: string | null;
  lastTrackId: number | null;
  lastTrackName?: string | null;
  lastTrackDurationSec?: number | null;
  lastPositionSec: number;
  metadataScraped: boolean;
  titleLocked?: boolean;
  createdAt: string;
  updatedAt: string;
  cvs: string[];
  tags: string[];
  collections: number[];
  isCloudOnly?: boolean;
  isDownloaded?: boolean;
}

export interface MediaEntry {
  id: number;
  workId: number;
  virtualPath: string;
  name: string;
  parentPath: string;
  isDir: boolean;
  isArchiveContainer: boolean;
  archivePath: string | null;
  innerPath: string | null;
  kind: MediaKind;
  sizeBytes: number;
  durationSec: number | null;
  audioFormat: string | null;
  sampleRate: number | null;
  bitrateKbps: number | null;
  matchedSubtitleId: number | null;
  mediaUrl: string | null;
  lastPosition: number;
  mountedSubtitlePath?: string | null;
  mountedSubtitleName?: string | null;
  remoteWorkCode?: string | null;
  remoteOptimizedName?: string | null;
  remoteRevision?: string | null;
  isScrambled?: boolean;
}

export interface WorkDetail extends WorkSummary {
  description: string | null;
  notes: string;
  launchTarget: string | null;
  sampleImages: string[];
  illustrators: string[];
  scenarios: string[];
  files: MediaEntry[];
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface ParsedSubtitle {
  fileId: number;
  fileName: string;
  format: 'lrc' | 'vtt' | 'srt' | string;
  encoding: string;
  cues: SubtitleCue[];
}

export interface Collection {
  id: number;
  name: string;
  description: string;
  color: string;
  workCount: number;
  createdAt: string;
}

export interface FacetItem {
  name: string;
  count: number;
}

export interface LibraryStats {
  totalWorks: number;
  audioWorks: number;
  comicWorks: number;
  gameWorks: number;
  mixedWorks: number;
  archiveWorks: number;
  scrapedWorks: number;
  subtitledWorks: number;
  totalCvs: number;
  totalCircles: number;
  totalTags: number;
  totalSizeBytes: number;
}

export interface WorkQuery {
  search?: string;
  workType?: string;
  cv?: string;
  circle?: string;
  tag?: string;
  ageRating?: string;
  progressStatus?: string;
  minRating?: number;
  collectionId?: number;
  sourceType?: string;
  hasSubtitles?: boolean;
  isArchive?: boolean;
  onlyRecent?: boolean;
  onlyFavorites?: boolean;
  randomSeed?: number;
  sortBy?:
    | 'created_at'
    | 'release_date'
    | 'last_played_at'
    | 'user_rating'
    | 'dlsite_rating'
    | 'work_code'
    | 'title'
    | 'random';
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface WorkListResponse {
  items: WorkSummary[];
  total: number;
}

export interface WorkMetadataPatch {
  title?: string;
  workCode?: string;
  sourceType?: SourceType;
  workType?: WorkType;
  circleName?: string;
  seriesName?: string;
  ageRating?: AgeRating;
  releaseDate?: string;
  description?: string;
  notes?: string;
  userRating?: number;
  progressStatus?: ProgressStatus;
  launchTarget?: string;
  cvs?: string[];
  tags?: string[];
  illustrators?: string[];
  scenarios?: string[];
}

export type ProxyMode = 'system' | 'direct' | 'custom';
export type GlassMode = 'standard' | 'enhanced' | 'off';

export interface AppSettings {
  dlsiteLocale: 'zh_CN' | 'zh_TW' | 'ja_JP' | 'en_US';
  proxyMode: ProxyMode;
  proxyUrl: string;
  scrapeDelayMs: number;
  cacheMaxMb: number;
  theme: 'system' | 'dark' | 'light';
  glassMode?: GlassMode;
  accentColor: string;
  autoScrapeOnScan: boolean;
  downloadDir: string;
  shortcuts?: Record<string, string>;
  globalHotkeysEnabled?: boolean;
  globalHotkeys?: Record<string, string>;
}

export interface MetadataFetchProgress {
  running: boolean;
  cancelled: boolean;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  currentCode: string | null;
  currentTitle: string | null;
  unfetchedRemaining: number;
  totalEligible: number;
}

export interface TaskbarPlaybackState {
  hasTrack: boolean;
  isPlaying: boolean;
  progressRatio: number;
  title?: string | null;
}

export interface GlobalHotkeySyncResult {
  registered: string[];
  conflicts: string[];
}

export interface ScanReport {
  rootId: number;
  rootPath: string;
  worksAdded: number;
  worksUpdated: number;
  filesIndexed: number;
  archivesIndexed: number;
  errors: string[];
}

export interface ScrapeResult {
  workId: number;
  workCode: string;
  success: boolean;
  message: string;
}

export interface BatchScrapeReport {
  total: number;
  succeeded: number;
  failed: number;
  results: ScrapeResult[];
}

export interface TextPreview {
  fileId: number;
  fileName: string;
  encoding: string;
  content: string;
}

export interface FileTreeNode {
  entry?: MediaEntry;
  name: string;
  virtualPath: string;
  isDir: boolean;
  isArchiveContainer: boolean;
  children: FileTreeNode[];
}

export interface DlsiteAccountStatus {
  loggedIn: boolean;
  customerId: string | null;
  loggedInAt: string | null;
  purchaseCount: number;
  lastSyncedAt: string | null;
  loginWindowOpen: boolean;
}

export interface DlsitePurchasedWork {
  workCode: string;
  title: string;
  originalTitle?: string | null;
  titleLocked?: boolean;
  metadataFetched?: boolean;
  description?: string | null;
  dlsiteRating?: number | null;
  dlsiteReviewCount?: number;
  illustrators?: string[];
  scenarios?: string[];
  workType: WorkType;
  dlsiteWorkType: string | null;
  circleName: string | null;
  circleId: string | null;
  ageRating: AgeRating;
  coverUrl: string | null;
  thumbUrl: string | null;
  purchasedAt: string | null;
  releaseDate: string | null;
  updatedAt: string | null;
  contentSizeBytes: number;
  downloadable: boolean;
  cvs: string[];
  tags: string[];
  localWorkId: number | null;
  localSourcePath: string | null;
  mountedSubtitleCount: number;
  localDurationSec?: number;
  localIsArchive?: boolean;
}

export interface DlsitePurchaseQuery {
  search?: string;
  workType?: string;
  ageRating?: string;
  localStatus?: 'all' | 'local' | 'cloud_only';
  sortBy?:
    | 'purchased_at'
    | 'release_date'
    | 'title'
    | 'work_code'
    | 'content_size_bytes';
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface DlsitePurchaseListResponse {
  items: DlsitePurchasedWork[];
  total: number;
  localCount: number;
  cloudOnlyCount: number;
  lastSyncedAt: string | null;
}

export interface DlsiteSyncReport {
  totalSales: number;
  syncedWorks: number;
  matchedLocal: number;
}

export interface MountedSubtitle {
  workKey: string;
  trackVpath: string;
  subtitlePath: string;
  subtitleName: string;
}

export interface TrackMatchInput {
  virtualPath: string;
  name: string;
}

export interface BatchMountSubtitleReport {
  matched: number;
  totalSubtitlesFound: number;
  mappings: MountedSubtitle[];
}

export interface DlsitePlayTreeResponse {
  workCode: string;
  playable: boolean;
  message: string | null;
  revision: string | null;
  files: MediaEntry[];
  mountedSubtitles: MountedSubtitle[];
}

export interface DownloadTaskState {
  workCode: string;
  title: string;
  status:
    | 'queued'
    | 'resolving'
    | 'downloading'
    | 'scanning'
    | 'completed'
    | 'failed'
    | 'cancelled';
  targetDir: string;
  currentFile: string | null;
  partIndex: number;
  totalParts: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number;
  savedPaths: string[];
  localWorkId: number | null;
  error: string | null;
}
