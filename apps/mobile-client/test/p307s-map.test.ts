import { expect, it } from 'vitest';
import { mapHeight, mapLayout, MARKER_SIZE } from '../src/map';

// A 3x display can report dimensions in thirds of a layout pixel.
const narrow = 662 / 3;
const tall = mapHeight(narrow, 50);

it.each([
  [narrow, tall],
  [tall, narrow],
])('keeps all pins tappable on a %s × %s map', (width, height) => {
  const salons = Array.from({ length: 50 }, (_, id) => ({ id, latitude: 52.23, longitude: 21.01 }));

  const { markers } = mapLayout(salons, width, height)!;
  expect(markers.map(({ item }) => item)).toEqual(salons);
  const gaps = markers.flatMap((pin, i) =>
    markers
      .slice(i + 1)
      .map((other) => Math.max(Math.abs(pin.x - other.x), Math.abs(pin.y - other.y))),
  );
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(MARKER_SIZE);
});
