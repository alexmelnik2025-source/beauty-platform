import { expect, it } from 'vitest';
import type { FavoriteSalon } from '../src/api';
import { distinctFavoriteSalons } from '../src/favorite';
import { parseRecent, rememberViewed } from '../src/recent';

it('keeps the first favorite card and its booking state when a salon appears twice', () => {
  const first: FavoriteSalon = {
    slug: 'studio',
    name: 'Studio Nova',
    addedAt: '2026-12-01T10:00:00Z',
    bookable: false,
    timezone: 'Europe/Warsaw',
    todayHours: [],
    addressLine: 'Prosta 1',
    postalCode: '00-001',
    state: null,
    city: 'Warszawa',
  };
  const second = { ...first, slug: 'another' };
  expect(distinctFavoriteSalons([first, second, { ...first, bookable: true }])).toEqual([
    first,
    second,
  ]);
});

it('recognizes the same case-insensitive salon link in saved and newly viewed salons', () => {
  const saved = parseRecent(
    JSON.stringify([
      { slug: ' STUDIO ', name: 'Old' },
      { slug: 'studio', name: 'Older' },
    ]),
  );
  expect(saved).toEqual([{ slug: 'studio', name: 'Old' }]);
  expect(rememberViewed(saved, { slug: 'Studio', name: 'Current' })).toEqual([
    { slug: 'studio', name: 'Current' },
  ]);
});
