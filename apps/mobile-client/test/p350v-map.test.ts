import { expect, it } from 'vitest';
import { cameraAt, cameraLayout, mapLayout, moveCamera, type MapPoint } from '../src/map';

const salon = { latitude: 0, longitude: 0 };
const missing = [
  { latitude: null, longitude: 0 },
  { latitude: 0, longitude: null },
  { latitude: '', longitude: '' },
  {},
] as unknown as MapPoint[];

it('does not widen the 320px salon view for denied or incomplete device positions', () => {
  const warsaw = { latitude: 52.23, longitude: 21.01 };
  const fit = (device: MapPoint | null) => mapLayout([warsaw], 320, 300, 32, undefined, device)!;
  const denied = fit(null);
  expect(denied.markers).toEqual([{ item: warsaw, x: 160, y: 150 }]);
  expect(denied.zoom).toBe(16);
  for (const point of missing) expect(fit(point)).toEqual(denied);
  const granted = fit(salon);
  expect(granted.zoom).toBeLessThan(denied.zoom);
  expect(granted.markers.map(({ item }) => item)).toEqual([warsaw]);
});

it('keeps the dragged camera and tiles when the last complete coordinates disappear', () => {
  const camera = moveCamera(cameraAt(salon, 12), { x: 75, y: -45, scale: 1 });
  const layout = (points: MapPoint[]) => cameraLayout(points, 320, 300, camera)!;
  const before = layout([...missing, salon]);
  expect(before.markers).toEqual([{ item: salon, x: 235, y: 105 }]);
  expect(before.tiles.length).toBeGreaterThan(0);
  expect(layout(missing)).toEqual({ ...before, camera, markers: [] });
});
