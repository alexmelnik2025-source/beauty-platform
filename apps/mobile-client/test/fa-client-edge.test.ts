import { describe, expect, it } from 'vitest';
import type { ClientAppointment } from '../src/api';
import { favoriteSpecialists } from '../src/favorite';
import { formatPrice } from '../src/format';
import { FALLBACK_ZOOM, mapLayout, MARKER_SIZE } from '../src/map';
import { parseRecent, rememberViewed } from '../src/recent';

describe('currency at the safe integer boundary', () => {
  it.each([
    [Number.MAX_SAFE_INTEGER, 'PLN', 'pl', '90 071 992 547 409,91 zł'],
    [-Number.MAX_SAFE_INTEGER, 'PLN', 'en', '-PLN 90,071,992,547,409.91'],
    [Number.MAX_SAFE_INTEGER - 1, 'KWD', 'en', 'KWD 90,071,992,547,409.900'],
    [9_007_199_254_740_949, 'JPY', 'en', 'JP¥90,071,992,547,409'],
    [-9_007_199_254_740_950, 'JPY', 'en', '-JP¥90,071,992,547,410'],
  ] as const)('formats %s in %s (%s)', (amount, currency, locale, label) => {
    expect(formatPrice(amount, currency, locale).replace(/\s/g, ' ')).toBe(label);
  });
});

describe('catalogue map at 320 × 300', () => {
  const layout = (longitudes: number[]) =>
    mapLayout(
      longitudes.map((longitude) => ({ longitude, latitude: 0 })),
      320,
      300,
    )!;

  it.each([
    [179.99, -179.99],
    [-179.99, 179.99],
  ])('fits %s° and %s° across adjacent world tiles', (a, b) => {
    const { zoom, markers, tiles } = layout([a, b]);
    expect(zoom).toBe(14);
    expect(markers.map(({ item }) => item.longitude)).toEqual([a, b]);
    for (const marker of markers) expect(marker.x).toBeGreaterThanOrEqual(32);
    for (const marker of markers) expect(marker.x).toBeLessThanOrEqual(320 - 32);
    const columns = tiles.map(({ url }) => Number(url.split('/').at(-2)));
    expect(new Set(columns)).toEqual(new Set([2 ** zoom - 1, 0]));
  });

  it('keeps both ends of the same meridian and drops out-of-range coordinates', () => {
    const { markers, zoom } = layout([-181, -180, 180, 181]);
    expect(zoom).toBe(16);
    expect(markers.map(({ item }) => item.longitude)).toEqual([-180, 180]);
    expect(layout([181])).toMatchObject({ zoom: FALLBACK_ZOOM, markers: [] });
  });

  it.each([26, 42])(
    'gives all %i salons at the same address separate in-bounds touch targets',
    (count) => {
      const { markers } = layout(Array(count).fill(21));
      expect(markers).toHaveLength(count);
      for (const [index, marker] of markers.entries()) {
        expect(marker.x).toBeGreaterThanOrEqual(MARKER_SIZE / 2);
        expect(marker.x).toBeLessThanOrEqual(320 - MARKER_SIZE / 2);
        expect(marker.y).toBeGreaterThanOrEqual(MARKER_SIZE / 2);
        expect(marker.y).toBeLessThanOrEqual(300 - MARKER_SIZE / 2);
        for (const previous of markers.slice(0, index)) {
          expect(
            Math.max(Math.abs(marker.x - previous.x), Math.abs(marker.y - previous.y)),
          ).toBeGreaterThanOrEqual(MARKER_SIZE);
        }
      }
    },
  );
});

it('offers an available specialist when more visits were with a deactivated one', () => {
  const visit = (id: string, staffId: string | null) =>
    ({
      status: 'completed',
      start: '2026-11-20T12:00:00Z',
      salon: { name: 'Studio' },
      staff: { id, displayName: id },
      service: { name: 'Cut' },
      bookAgain: { slug: 'studio', serviceId: 'cut', staffId },
    }) as ClientAppointment;
  const past = [visit('Ola', null), visit('Ola', null), visit('Anna', 'Anna')];
  expect(favoriteSpecialists(past)).toMatchObject([
    { staffName: 'Anna', visits: 1, preset: { staffId: 'Anna', serviceId: 'cut' } },
  ]);
  expect(favoriteSpecialists(past.slice(0, 2))).toEqual([]);
});

it('reopens the same recent salon once under its current name after restoring an old list', () => {
  const other = { slug: 'other', name: 'Other' };
  const saved = parseRecent(
    JSON.stringify([other, { slug: ' studio ', name: 'Old' }, { slug: 'studio', name: 'Older' }]),
  );
  expect(saved).toEqual([other, { slug: 'studio', name: 'Old' }]);
  const salon = { slug: 'studio', name: 'Studio' };
  const recent = rememberViewed(saved, salon);
  expect(rememberViewed(recent, salon)).toEqual([salon, other]);
  expect(rememberViewed(recent, { slug: '', name: 'Invalid' })).toEqual(recent);
});
