import { expect, it } from 'vitest';
import { buildWorkQuery, defaultFilters } from './libraryQuery';
import { getNavKey, isWorksNav } from './navigation';

it('omits inactive filters and trims search before the query goes to SQLite', () => {
  const query = buildWorkQuery(
    { type: 'all' },
    '   ',
    defaultFilters,
    'title',
    'asc',
  );
  expect(JSON.parse(JSON.stringify(query))).toEqual({
    sortBy: 'title',
    sortDir: 'asc',
    limit: 300,
    offset: 0,
  });
});

it('combines a collection with facets, source, rating and subtitle filters', () => {
  const filters = {
    ...defaultFilters,
    activeCv: 'Voice',
    activeTag: 'ASMR',
    sourceFilter: 'cloud_only',
    onlySubtitled: true,
    minRating: 4,
  };
  expect(
    buildWorkQuery(
      { type: 'collection', collectionId: 7 },
      '  RJ123  ',
      filters,
      'title',
      'asc',
    ),
  ).toMatchObject({
    collectionId: 7,
    search: 'RJ123',
    cv: 'Voice',
    tag: 'ASMR',
    sourceType: 'cloud_only',
    hasSubtitles: true,
    minRating: 4,
  });
});

it('keeps recent and favorite ordering independent of the library sort', () => {
  const filters = { ...defaultFilters, minRating: 3 };
  const recent = buildWorkQuery(
    { type: 'recent' },
    '',
    filters,
    'title',
    'asc',
  );
  const favorites = buildWorkQuery(
    { type: 'favorites' },
    '',
    filters,
    'title',
    'asc',
  );
  expect(recent).toMatchObject({
    onlyRecent: true,
    sortBy: 'last_played_at',
    sortDir: 'desc',
    minRating: 3,
  });
  expect(favorites).toMatchObject({
    minRating: 5,
    sortBy: 'created_at',
    sortDir: 'desc',
  });
  expect(filters.minRating).toBe(3);
});

it('distinguishes collections and media types and excludes dedicated search from library queries', () => {
  expect(getNavKey({ type: 'collection', collectionId: 1 })).not.toBe(
    getNavKey({ type: 'collection', collectionId: 2 }),
  );
  const audio = { type: 'workType', workType: 'audio' } as const;
  expect(isWorksNav(audio)).toBe(true);
  expect(
    buildWorkQuery(audio, '', defaultFilters, 'created_at', 'desc').workType,
  ).toBe('audio');
  expect(isWorksNav({ type: 'search' })).toBe(false);
  expect(isWorksNav({ type: 'dlsitePurchases' })).toBe(false);
});
