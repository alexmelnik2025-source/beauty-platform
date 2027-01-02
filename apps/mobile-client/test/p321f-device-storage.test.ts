import { afterEach, expect, it, vi } from 'vitest';
import type { FavoriteSalon } from '../src/api';
import { distinctFavoriteSalons } from '../src/favorite';
import { rememberViewed } from '../src/recent';
import { catalogLanguagesStore, recentSalonsStore } from '../src/storage';

const secure = vi.hoisted(() => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
afterEach(() => vi.resetAllMocks());

it('skips empty language codes without losing valid choices', async () => {
  secure.getItemAsync.mockResolvedValue(JSON.stringify(['pl', '', null, '  ', 'uk']));
  await expect(catalogLanguagesStore.get()).resolves.toEqual(['pl', 'uk']);
});

it('recovers after truncated history, empty storage and a failed native save', async () => {
  let stored = '';
  secure.getItemAsync.mockResolvedValueOnce('[{"slug":"a"').mockImplementation(async () => stored);
  secure.setItemAsync
    .mockRejectedValueOnce(new Error('Storage full'))
    .mockImplementation(async (_key, value: string) => {
      stored = value;
    });

  await expect(recentSalonsStore.get()).resolves.toEqual([]);
  const salon = { slug: 'studio', name: 'Studio' };
  await recentSalonsStore.set([salon]);
  await expect(recentSalonsStore.get()).resolves.toEqual([]);
  await recentSalonsStore.set([salon]);
  await expect(recentSalonsStore.get()).resolves.toEqual([salon]);
});

it('moves the fifth salon to the front without evicting another until a new visit', async () => {
  const salons = ['a', 'b', 'c', 'd', 'e', 'f'].map((slug) => ({ slug, name: slug }));
  secure.getItemAsync.mockResolvedValue(
    JSON.stringify([null, { slug: ' A ', name: 'a' }, ...salons]),
  );
  const saved = await recentSalonsStore.get();
  expect(saved).toEqual(salons.slice(0, 5));
  const updated = { slug: 'e', name: 'New name' };
  const revisited = rememberViewed(saved, { ...updated, slug: ' E ' });
  expect(revisited).toEqual([updated, ...salons.slice(0, 4)]);
  expect(rememberViewed(revisited, salons[5]!)).toEqual([
    salons[5],
    updated,
    ...salons.slice(0, 3),
  ]);
});

it('keeps the first favorite for equivalent salon links and preserves same-name branches', () => {
  const first: FavoriteSalon = {
    slug: 'studio',
    name: 'Studio',
    addedAt: '2026-12-28T10:00:00Z',
    bookable: false,
    timezone: 'Europe/Warsaw',
    todayHours: [],
    addressLine: 'Prosta 1',
    postalCode: '00-001',
    state: null,
    city: 'Warszawa',
  };
  const branch = { ...first, slug: 'studio-2' };
  const older = { ...first, slug: ' STUDIO ', addedAt: '2026-12-01T10:00:00Z', bookable: true };
  expect(distinctFavoriteSalons([first, branch, older])).toEqual([first, branch]);
});
