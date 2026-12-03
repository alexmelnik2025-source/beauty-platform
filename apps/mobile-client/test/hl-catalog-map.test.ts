import { expect, it, vi } from 'vitest';
import { ClientApi, PAGE_SIZE } from '../src/api';
import { hasCoordinates, locate } from '../src/location';
import { FALLBACK_ZOOM, mapLayout } from '../src/map';
import { catalogSearch } from '../src/salon';

it('keeps search and open-now filters when switching to nearest-first or denying location', async () => {
  const fetchFn = vi.fn(async (_url: string) => Response.json({ items: [] }));
  const api = new ClientApi('https://api.test', { get: vi.fn(), set: vi.fn() }, fetchFn);
  const denied = await locate({ getCurrentPosition: (_, fail) => fail({ code: 1 }) });
  expect(denied).toBeNull();
  await api.directory(catalogSearch('  Łódź centrum  ', true, denied));
  const coords = { latitude: 0, longitude: 21.0122 };
  const granted = await locate({ getCurrentPosition: (ok) => ok({ coords }) });
  await api.directory(catalogSearch('  Łódź centrum  ', true, granted));
  await api.directory(catalogSearch('  ', false, null));
  const queries = fetchFn.mock.calls.map(([url]) => Object.fromEntries(new URL(url).searchParams));
  const paging = { page: '1', pageSize: String(PAGE_SIZE) };
  expect(queries).toEqual([
    { ...paging, q: 'Łódź centrum', openNow: 'true' },
    { ...paging, q: 'Łódź centrum', openNow: 'true', near: '0.0000,21.0122' },
    paging,
  ]);
});

it('treats an invalid device position like unavailable geolocation', async () => {
  const coords = { latitude: NaN, longitude: 181 };
  expect(await locate({ getCurrentPosition: (ok) => ok({ coords }) })).toBeNull();
});

it('omits salons with missing or unusable coordinates and keeps the country map when none remain', () => {
  const missing = [
    { latitude: null, longitude: null },
    { latitude: 0, longitude: null },
    { latitude: null, longitude: 0 },
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: Infinity },
    { latitude: NaN, longitude: 0 },
  ];
  const empty = mapLayout(missing.filter(hasCoordinates), 300, 300);
  expect(empty?.zoom).toBe(FALLBACK_ZOOM);
  expect(empty?.markers).toEqual([]);
  expect(empty?.tiles.length).toBeGreaterThan(0);
  const atZero = { latitude: 0, longitude: 0 };
  const pins = [...missing, atZero].filter(hasCoordinates);
  expect(pins).toEqual([atZero]);
  expect(mapLayout(pins, 300, 300)?.markers.map(({ item }) => item)).toEqual([atZero]);
});
