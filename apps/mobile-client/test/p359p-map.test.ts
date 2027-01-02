import { expect, it } from 'vitest';
import { cameraLayout, mapLayout, MARKER_SIZE, moveCamera } from '../src/map';

it('keeps overlapping pins in their slots when invalid neighbours enter a dragged 320px map', () => {
  const address = { latitude: 52.23, longitude: 21.01 };
  const salons = ['a', 'b', 'c'].map((slug) => ({ ...address, slug }));
  const invalid = [
    { ...address, slug: 'bad-lat', latitude: NaN },
    { ...address, slug: 'bad-lon', longitude: 181 },
  ];
  const mixed = [invalid[0]!, salons[0]!, invalid[1]!, ...salons.slice(1)];
  const fit = mapLayout(salons, 320, 300)!;
  const camera = moveCamera(fit.camera, { x: 21, y: -13, scale: 1 });
  const clean = cameraLayout(salons, 320, 300, camera)!;
  expect(clean.markers.map(({ item }) => item.slug)).toEqual(['a', 'b', 'c']);
  expect(cameraLayout(mixed, 320, 300, camera)).toEqual(clean);
  for (const [index, pin] of clean.markers.entries()) {
    expect(Math.min(pin.x, 320 - pin.x, pin.y, 300 - pin.y)).toBeGreaterThanOrEqual(
      MARKER_SIZE / 2,
    );
    for (const other of clean.markers.slice(index + 1)) {
      expect(Math.max(Math.abs(pin.x - other.x), Math.abs(pin.y - other.y))).toBeGreaterThanOrEqual(
        MARKER_SIZE,
      );
    }
  }
});
