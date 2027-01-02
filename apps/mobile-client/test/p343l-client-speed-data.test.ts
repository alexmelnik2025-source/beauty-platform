import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon, type MarketProfile } from '../src/api';
import { useClientMarket } from '../src/clientMarket';
import { mapHeight, mapLayout, type MapPoint } from '../src/map';
import { filterSalons, serviceGroups } from '../src/salon';
import { useCatalogQuery } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({}));

const salons = Array.from({ length: 2000 }, (_, i): DirectorySalon & MapPoint => ({
  slug: String(i),
  name: `Studio${i}`,
  city: 'Łódź',
  addressLine: `Prosta ${i}`,
  postalCode: '90-001',
  state: null,
  latitude: 51.75 + Math.floor(i / 50) * 0.001,
  longitude: 19.45 + (i % 50) * 0.001,
  languages: ['pl'],
  currency: 'PLN',
  priceFromGrosze: 5000,
  priceServiceName: null,
  staffSpeaking: null,
  specialties: ['barber'],
  photoUrl: null,
  distanceKm: null,
  rating: null,
  reviewCount: 0,
  timezone: 'Europe/Warsaw',
  todayHours: [],
}));

it('lays out 2000 salons without losing or stacking pins on a narrow map', () => {
  const height = mapHeight(360, salons.length);
  // Allow for slow CI workers but catch a full scan of placed pins for each candidate cell.
  const start = performance.now();
  const { markers } = mapLayout(salons, 360, height)!;
  const elapsed = performance.now() - start;
  expect(markers.map((m) => m.item.slug)).toEqual(salons.map((s) => s.slug));
  expect(new Set(markers.map((m) => `${m.x},${m.y}`)).size).toBe(salons.length);
  expect(elapsed).toBeLessThan(1000);
});

it('scans at most one name per salon per edit, including backspace and clear', () => {
  let reads = 0;
  const items = salons.map((salon) => ({
    ...salon,
    get name() {
      reads++;
      return salon.name;
    },
  }));
  for (const [query, count] of [
    ['l', 2000],
    ['lodz', 2000],
    ['lodz studio1', 1111],
    ['lodz studio19', 111],
    ['lodz studio199', 11],
    ['lodz studio1999', 1],
    ['lodz studio199', 11],
    ['', 2000],
  ] as const) {
    reads = 0;
    const matches = filterSalons(items, query);
    expect(reads).toBeLessThanOrEqual(query ? items.length : 0);
    expect(matches).toHaveLength(count);
    expect(matches.at(-1)?.slug).toBe('1999');
  }
});

it('groups 300 services for a specialist without rescanning the list for each category', () => {
  const categories = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `Group ${i}` }));
  let reads = 0;
  const services = Array.from({ length: 300 }, (_, i) => ({
    id: String(i),
    name: `Service ${i}`,
    get categoryId() {
      reads++;
      return String(i % categories.length);
    },
    description: null,
    durationMinutes: 45,
    durationFromMinutes: 45,
    durationToMinutes: 45,
    priceGrosze: 9000,
    priceFromGrosze: 9000,
    priceServiceName: null,
    priceToGrosze: 9000,
    wishPhotos: false,
  }));
  const preferred = services.slice(-15).map((s) => s.id);
  const groups = serviceGroups({ categories, services }, preferred);
  expect(reads).toBeLessThanOrEqual(services.length);
  expect(groups).toHaveLength(30);
  expect(groups.slice(0, 15).map((g) => g.services[0]!.id)).toEqual(preferred);
  expect(groups.flatMap((g) => g.services.map((s) => s.id)).sort()).toEqual(
    services.map((s) => s.id).sort(),
  );
});

it('commits only the final query while sharing one pending Market load across edits', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  let resolve!: (profile: MarketProfile) => void;
  const pending = new Promise<MarketProfile>((done) => {
    resolve = done;
  });
  const load = vi.spyOn(api, 'marketProfile').mockReturnValue(pending);
  const sessionEnded = vi.fn();
  let query!: ReturnType<typeof useCatalogQuery>;
  let market!: ReturnType<typeof useClientMarket>;
  function Probe() {
    query = useCatalogQuery('');
    market = useClientMarket(api, true, sessionEnded);
    return null;
  }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await act(async () => root.render(createElement(Probe)));
    const input = 'Łódź Studio1999';
    for (let i = 1; i <= input.length; i++) {
      await act(async () => {
        query.edit(input.slice(0, i));
        vi.advanceTimersByTime(60);
      });
      expect(query.search).toBe('');
    }
    await act(async () => resolve({ selection: null, countries: [] }));
    expect(market.profile).toBeDefined();
    await act(async () => {
      vi.advanceTimersByTime(290);
    });
    expect(query.search).toBe(input);
    expect(query.typing).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
