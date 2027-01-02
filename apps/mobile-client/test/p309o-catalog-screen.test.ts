import { expect, it, vi } from 'vitest';
import type { PublicSalonDirectory } from '../src/api';
import { readCatalogPage, validateCatalogPage } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({}));

const salon = {
  slug: 'studio',
  name: 'Studio',
  city: 'Warszawa',
  addressLine: 'Bema 1',
  postalCode: '01-233',
  state: null,
  languages: [],
  todayHours: [],
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  specialties: [],
  latitude: null,
  longitude: null,
  distanceKm: null,
  priceFromGrosze: null,
  priceServiceName: null,
  staffSpeaking: null,
  photoUrl: null,
  rating: null,
  reviewCount: 0,
};

const page: PublicSalonDirectory = {
  items: [salon],
  page: 2,
  pageSize: 50,
  pageCount: 2,
  total: 51,
  languageCounts: {},
  specialtyCounts: {},
  openNowCount: 0,
  correctedQuery: null,
};

it.each([
  ['missing list', { items: undefined }],
  ['missing salon', { items: [null] }],
  ['missing slug', { items: [{ ...salon, slug: undefined }] }],
  ['missing languages', { items: [{ ...salon, languages: undefined }] }],
  ['missing opening hours', { items: [{ ...salon, todayHours: undefined }] }],
  ['missing language counts', { languageCounts: null }],
  ['missing specialty counts', { specialtyCounts: undefined }],
  ['missing total', { total: undefined }],
  ['missing page number', { page: undefined }],
  ['missing page count', { pageCount: undefined }],
] as const)('reports an incomplete page (%s) and allows retry', async (_, partial) => {
  const request = { current: null };
  const commit = vi.fn();
  const load = (response: unknown) =>
    readCatalogPage(
      request,
      () => Promise.resolve(response as PublicSalonDirectory).then(validateCatalogPage),
      commit,
      2,
    );
  await load({ ...page, ...partial });
  expect(commit.mock.calls).toEqual([[{ error: expect.any(Error) }]]);
  await load(page);
  expect(commit).toHaveBeenLastCalledWith({ data: page });
});
