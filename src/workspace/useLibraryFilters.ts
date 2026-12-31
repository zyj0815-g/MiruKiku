import { useMemo, useState } from 'react';
import type { WorkQuery } from '../types';
import {
  buildWorkQuery,
  defaultFilters,
  type LibraryFilters,
} from './libraryQuery';
import type { NavSection } from './navigation';

export function useLibraryFilters(nav: NavSection) {
  const [filters, setFilters] = useState(defaultFilters);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<WorkQuery['sortBy']>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const workQuery = useMemo(
    () => buildWorkQuery(nav, search, filters, sortBy, sortDir),
    [nav, search, filters, sortBy, sortDir],
  );
  const patchFilters = (patch: Partial<LibraryFilters>) =>
    setFilters((prev) => ({ ...prev, ...patch }));
  const clearFilters = () => setFilters(defaultFilters);
  const activeKeys = (
    Object.keys(defaultFilters) as (keyof LibraryFilters)[]
  ).filter((key) => filters[key] !== defaultFilters[key]);
  const clearFilter = (key: keyof LibraryFilters) =>
    patchFilters({ [key]: defaultFilters[key] });

  return {
    filters,
    patchFilters,
    clearFilters,
    clearFilter,
    activeKeys,
    search,
    setSearch,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    viewMode,
    setViewMode,
    workQuery,
  };
}

export type LibraryControls = ReturnType<typeof useLibraryFilters>;
