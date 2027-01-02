import { expect, jest, test } from '@jest/globals';
import type { DirectorySalon, PublicSalonDirectory } from '../src/api';
import { mergeSalons, readCatalogPage } from '../src/screens/CatalogScreen';

jest.mock('../src/screens/home/icons/location-arrow.png', () => 1);

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/storage', () => ({}));

const empty: PublicSalonDirectory = {
  items: [],
  page: 1,
  pageSize: 50,
  total: 0,
  pageCount: 0,
  languageCounts: {},
  specialtyCounts: {},
  openNowCount: 0,
  correctedQuery: null,
};

test.each(['success', 'failure'])(
  'ignores a late %s after changing the query or filters',
  async (outcome) => {
    const request = { current: null };
    const commit = jest.fn();
    let finish!: () => void;
    const old = readCatalogPage(
      request,
      () =>
        new Promise((resolve, reject) => {
          finish = () => (outcome === 'success' ? resolve(empty) : reject(new TypeError()));
        }),
      commit,
    );
    const current = { ...empty, specialtyCounts: { barber: 1 } };
    await readCatalogPage(request, async () => current, commit);
    finish();
    await old;
    expect(commit.mock.calls).toEqual([[{ data: current }]]);
  },
);

test('a stalled request reports an error and only the successful retry returns an empty page', async () => {
  jest.useFakeTimers();
  try {
    const request = { current: null };
    const commit = jest.fn();
    const stalled = readCatalogPage(request, () => new Promise(() => {}), commit);
    await jest.advanceTimersByTimeAsync(30_000);
    await stalled;
    expect(commit.mock.calls).toEqual([[{ error: expect.any(TypeError) }]]);
    await readCatalogPage(request, async () => empty, commit);
    expect(commit).toHaveBeenLastCalledWith({ data: empty });
  } finally {
    jest.useRealTimers();
  }
});

test('retrying a failed next page preserves order and removes overlapping salons', async () => {
  const first = { slug: 'first' } as DirectorySalon;
  const second = { slug: 'second' } as DirectorySalon;
  const third = { slug: 'third' } as DirectorySalon;
  let items = [first, second];
  const request = { current: null };
  const append: Parameters<typeof readCatalogPage>[2] = (result) => {
    if ('data' in result) items = mergeSalons(items, result.data.items);
  };
  await readCatalogPage(
    request,
    async () => {
      throw new TypeError();
    },
    append,
  );
  expect(items).toEqual([first, second]);
  const next = { ...empty, page: 2, pageCount: 2, total: 3, items: [second, third] };
  await readCatalogPage(request, async () => next, append);
  expect(items).toEqual([first, second, third]);
});
