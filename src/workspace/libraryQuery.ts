import type { WorkQuery } from '../types';
import type { NavSection } from './navigation';

export interface LibraryFilters {
  activeCv: string | null;
  activeCircle: string | null;
  activeTag: string | null;
  statusFilter: string;
  ageFilter: string;
  sourceFilter: string;
  minRating: number;
  onlySubtitled: boolean;
  onlyArchive: boolean;
}

export const defaultFilters: LibraryFilters = {
  activeCv: null,
  activeCircle: null,
  activeTag: null,
  statusFilter: 'all',
  ageFilter: 'all_ages_filter',
  sourceFilter: 'all',
  minRating: 0,
  onlySubtitled: false,
  onlyArchive: false,
};

export function buildWorkQuery(
  nav: NavSection,
  search: string,
  filters: LibraryFilters,
  sortBy: WorkQuery['sortBy'],
  sortDir: 'asc' | 'desc',
): WorkQuery {
  const {
    activeCv,
    activeCircle,
    activeTag,
    statusFilter,
    ageFilter,
    sourceFilter,
    minRating,
    onlySubtitled,
    onlyArchive,
  } = filters;
  const q: WorkQuery = {
    search: search.trim() || undefined,
    cv: activeCv || undefined,
    circle: activeCircle || undefined,
    tag: activeTag || undefined,
    progressStatus: statusFilter !== 'all' ? statusFilter : undefined,
    ageRating: ageFilter !== 'all_ages_filter' ? ageFilter : undefined,
    sourceType: sourceFilter !== 'all' ? sourceFilter : undefined,
    minRating: minRating > 0 ? minRating : undefined,
    hasSubtitles: onlySubtitled ? true : undefined,
    isArchive: onlyArchive ? true : undefined,
    sortBy,
    sortDir,
    limit: 300,
    offset: 0,
  };
  if (nav.type === 'workType') {
    q.workType = nav.workType;
  } else if (nav.type === 'collection') {
    q.collectionId = nav.collectionId;
  } else if (nav.type === 'recent') {
    q.onlyRecent = true;
    q.sortBy = 'last_played_at';
    q.sortDir = 'desc';
  } else if (nav.type === 'favorites') {
    q.minRating = 5;
    q.sortBy = 'created_at';
    q.sortDir = 'desc';
  }
  return q;
}
