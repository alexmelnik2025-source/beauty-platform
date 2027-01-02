import { expect, jest, test } from '@jest/globals';
import type { PublicSalonDirectory } from '../src/api';
import { readCatalogPage } from '../src/screens/CatalogScreen';

jest.mock('../src/screens/home/icons/location-arrow.png', () => 1);

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/storage', () => ({}));

const page: PublicSalonDirectory = {
  items: [],
  page: 2,
  pageSize: 50,
  total: 50,
  pageCount: 2,
  languageCounts: {},
  specialtyCounts: {},
  openNowCount: 0,
  correctedQuery: null,
};

test('two taps on More share one read and append once', async () => {
  const request = { current: null };
  const read = jest.fn(async (_signal: AbortSignal) => page);
  const append = jest.fn();
  await Promise.all([
    readCatalogPage(request, read, append, 2),
    readCatalogPage(request, read, append, 2),
  ]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0].aborted).toBe(false);
  expect(append.mock.calls).toEqual([[{ data: page }]]);
});

test('returning to an interrupted page and retrying an error both start fresh reads', async () => {
  const request: { current: AbortController | null } = { current: null };
  const commit = jest.fn();
  const interrupted = readCatalogPage(request, async () => page, commit, 2);
  request.current!.abort();
  const error = new TypeError('offline');
  await readCatalogPage(
    request,
    async () => {
      throw error;
    },
    commit,
    2,
  );
  await interrupted;
  await readCatalogPage(request, async () => page, commit, 2);
  expect(commit.mock.calls).toEqual([[{ error }], [{ data: page }]]);
});
