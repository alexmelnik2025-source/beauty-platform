import { expect, it } from 'vitest';
import { mapHeight, mapLayout, MARKER_SIZE } from '../src/map';

it('keeps all 50 same-address markers individually tappable at a 320px viewport', () => {
  const width = 320 - 2 * 20;
  const salons = Array.from({ length: 50 }, (_, id) => ({ id, latitude: 52.23, longitude: 21.01 }));
  const height = mapHeight(width, salons.length);
  const { markers } = mapLayout(salons, width, height)!;
  expect(markers.map((marker) => marker.item)).toEqual(salons);
  for (const [index, marker] of markers.entries()) {
    expect(marker.x).toBeGreaterThanOrEqual(MARKER_SIZE / 2);
    expect(marker.x).toBeLessThanOrEqual(width - MARKER_SIZE / 2);
    expect(marker.y).toBeGreaterThanOrEqual(MARKER_SIZE / 2);
    expect(marker.y).toBeLessThanOrEqual(height - MARKER_SIZE / 2);
    for (const other of markers.slice(index + 1)) {
      expect(
        Math.max(Math.abs(marker.x - other.x), Math.abs(marker.y - other.y)),
      ).toBeGreaterThanOrEqual(MARKER_SIZE);
    }
  }
});
