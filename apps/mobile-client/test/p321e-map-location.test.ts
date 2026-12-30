import { expect, it, vi } from 'vitest';
import { locate, nearestSalons, type Place } from '../src/location';
import { mapLayout, MARKER_SIZE } from '../src/map';

type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];

it('keeps zero and both geographic limits, ignoring incomplete and invalid positions', () => {
  const valid = [
    { latitude: 0, longitude: 0 },
    { latitude: 90, longitude: 180 },
    { latitude: -90, longitude: -180 },
  ];
  const invalid = [
    {},
    { latitude: null, longitude: 0 },
    { latitude: 0, longitude: undefined },
    { latitude: 90.00001, longitude: 0 },
    { latitude: 0, longitude: -180.00001 },
    { latitude: -Infinity, longitude: 0 },
    { latitude: 0, longitude: NaN },
  ] as Place[];
  expect(mapLayout(invalid, 320, 300)).toEqual(mapLayout([], 320, 300));
  const layout = mapLayout([...invalid, ...valid], 320, 300)!;
  expect(layout).toEqual(mapLayout(valid, 320, 300));
  expect(layout.markers.map(({ item }) => item)).toEqual(valid);
  for (const { x, y } of layout.markers) {
    expect(Math.min(x, y, 320 - x, 300 - y)).toBeGreaterThanOrEqual(MARKER_SIZE / 2);
  }
});

it('treats both spellings of the date line as one location with two tappable pins', () => {
  const points = [-180, 180].map((longitude) => ({ latitude: 0, longitude }));
  const { zoom, markers, tiles } = mapLayout(points, 320, 300)!;
  expect(zoom).toBe(16);
  expect(tiles.map(({ url }) => url)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('/16/65535/'),
      expect.stringContaining('/16/0/'),
    ]),
  );
  const [a, b] = markers;
  expect(Math.max(Math.abs(a!.x - b!.x), Math.abs(a!.y - b!.y))).toBeGreaterThanOrEqual(
    MARKER_SIZE,
  );
});

it('includes zero and exactly 30 km without rounding or coercing invalid distances', () => {
  const page = [30, null, NaN, Infinity, -Infinity, -0.001, 30.001, '0', 0, 30].map(
    (distanceKm, id) => ({ id, distanceKm }),
  ) as { id: number; distanceKm: number | null }[];
  expect(nearestSalons(page, 4)).toEqual([page[8], page[0], page[9]]);
  expect(nearestSalons(page, 0)).toEqual([]);
});

it('falls back when access to coordinates is denied after the provider returns', async () => {
  const provider = { getCurrentPosition: vi.fn<Lookup>() };
  const lookup = locate(provider);
  const [success] = provider.getCurrentPosition.mock.calls[0]!;
  success({
    get coords(): Place {
      throw new Error('Permission denied');
    },
  });
  await expect(lookup).resolves.toBeNull();
  const retry = locate(provider);
  const coords = { latitude: 0, longitude: -180 };
  provider.getCurrentPosition.mock.calls[1]![0]({ coords });
  await expect(retry).resolves.toEqual(coords);
});

it('ignores a late refusal from a previous attempt while retrying', async () => {
  const provider = { getCurrentPosition: vi.fn<Lookup>() };
  const first = locate(provider);
  const [, deny] = provider.getCurrentPosition.mock.calls[0]!;
  deny({ code: 1 });
  await expect(first).resolves.toBeNull();
  const retry = locate(provider);
  deny({ code: 1 });
  const coords = { latitude: -90, longitude: 0 };
  provider.getCurrentPosition.mock.calls[1]![0]({ coords });
  await expect(retry).resolves.toEqual(coords);
});
