import { describe, expect, it } from 'vitest';
import {
  cameraAt,
  cameraLayout,
  MAP_PAD,
  mapLayout,
  MARKER_SIZE,
  MAX_ZOOM,
  MIN_ZOOM,
  moveCamera,
  pointOnMap,
  zoomCamera,
} from '../src/map';

const centre = { latitude: 52.2297, longitude: 21.0122 };
const shop = { latitude: 52.1919, longitude: 20.9386 };
const W = 358;
const H = 300;

describe('the camera of the salon map', () => {
  it('keeps a point under the finger that drags the map', () => {
    const camera = cameraAt(centre, 13);
    const before = pointOnMap(shop, camera, W, H);
    const after = pointOnMap(shop, moveCamera(camera, { x: 120, y: -45, scale: 1 }), W, H);
    expect(after.x - before.x).toBeCloseTo(120, 5);
    expect(after.y - before.y).toBeCloseTo(-45, 5);
  });

  it('zooms by whole levels between the limits', () => {
    const camera = cameraAt(centre, 13);
    expect(moveCamera(camera, { x: 0, y: 0, scale: 2 }).zoom).toBe(14);
    expect(moveCamera(camera, { x: 0, y: 0, scale: 0.25 }).zoom).toBe(11);
    expect(moveCamera(camera, { x: 0, y: 0, scale: 1.1 }).zoom).toBe(13);
    expect(zoomCamera(cameraAt(centre, MAX_ZOOM), 1).zoom).toBe(MAX_ZOOM);
    expect(zoomCamera(cameraAt(centre, MIN_ZOOM), -1).zoom).toBe(MIN_ZOOM);
  });

  it('covers the visible map and its margin with tiles', () => {
    const { tiles } = cameraLayout([shop], W, H, cameraAt(centre, 13))!;
    expect(Math.min(...tiles.map((tile) => tile.x))).toBeLessThanOrEqual(-MAP_PAD);
    expect(Math.min(...tiles.map((tile) => tile.y))).toBeLessThanOrEqual(-MAP_PAD);
    expect(Math.max(...tiles.map((tile) => tile.x + 256))).toBeGreaterThanOrEqual(W + MAP_PAD);
    expect(Math.max(...tiles.map((tile) => tile.y + 256))).toBeGreaterThanOrEqual(H + MAP_PAD);
  });

  it('takes over the fitted view without moving a single salon', () => {
    const fitted = mapLayout([shop], W, H)!;
    const moved = cameraLayout([shop], W, H, fitted.camera)!;
    expect(moved.zoom).toBe(fitted.zoom);
    expect(moved.markers[0]!.x).toBeCloseTo(fitted.markers[0]!.x, 4);
    expect(moved.markers[0]!.y).toBeCloseTo(fitted.markers[0]!.y, 4);
  });

  it('drops far salons and keeps two salons of one address apart and steady', () => {
    const far = { latitude: 54.35, longitude: 18.65 };
    const camera = cameraAt(shop, 15);
    const first = cameraLayout([shop, shop, far], W, H, camera)!.markers;
    expect(first).toHaveLength(2);
    expect(
      Math.max(Math.abs(first[0]!.x - first[1]!.x), Math.abs(first[0]!.y - first[1]!.y)),
    ).toBeGreaterThanOrEqual(MARKER_SIZE);
    const next = cameraLayout(
      [shop, shop],
      W,
      H,
      moveCamera(camera, { x: 31, y: 17, scale: 1 }),
    )!.markers;
    next.forEach((pin, i) => {
      expect(pin.x - first[i]!.x).toBeCloseTo(31, 4);
      expect(pin.y - first[i]!.y).toBeCloseTo(17, 4);
    });
  });

  it('includes the client in the first view without a pin for them', () => {
    const view = mapLayout([shop], W, H, 32, undefined, centre)!;
    expect(view.markers).toHaveLength(1);
    const me = pointOnMap(centre, view.camera, W, H);
    expect(me.x).toBeGreaterThanOrEqual(0);
    expect(me.x).toBeLessThanOrEqual(W);
    expect(me.y).toBeGreaterThanOrEqual(0);
    expect(me.y).toBeLessThanOrEqual(H);
  });

  it('crosses the 180° meridian the short way', () => {
    const camera = cameraAt({ latitude: 0, longitude: 179.9 }, 10);
    const { x } = pointOnMap({ latitude: 0, longitude: -179.9 }, camera, W, H);
    expect(x - W / 2).toBeCloseTo((0.2 / 360) * 256 * 1024, 3);
  });
});
