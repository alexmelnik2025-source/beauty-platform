import { hasCoordinates } from './location';

/**
 * Task 160: the catalogue's map from OpenStreetMap tiles (free, no map provider, no extra
 * library). Web Mercator in pixels; no React Native here — tested with Vitest.
 */

export const TILE_SIZE = 256;

/** The middle of Poland and a zoom that shows the whole country — the map when no salon is on it. */
export const FALLBACK_CENTER: MapPoint = { latitude: 52.07, longitude: 19.48 };
export const FALLBACK_ZOOM = 6;

export interface MapPoint {
  latitude: number;
  longitude: number;
}

export interface MapTile {
  key: string;
  x: number;
  y: number;
  url: string;
}

export interface MapMarker<T> {
  item: T;
  x: number;
  y: number;
}

/** Web Mercator, the projection of OpenStreetMap tiles, in pixels at `zoom`. */
export function project(point: MapPoint, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const lat = (Math.max(-85.0511, Math.min(85.0511, point.latitude)) * Math.PI) / 180;
  return {
    x: ((point.longitude + 180) / 360) * scale,
    y: ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * scale,
  };
}

export const MARKER_SIZE = 44;
/** Keep every tap target reachable on narrow screens, including a full page of salons. */
export function mapHeight(width: number, markerCount: number) {
  const columns = Math.max(1, Math.floor(width / MARKER_SIZE));
  return Math.max(300, Math.ceil(markerCount / columns) * MARKER_SIZE);
}

const MARKER_RADIUS = MARKER_SIZE / 2;

/** Nearby pins must remain individually tappable, even when salons share an address. */
function separateMarkers<T>(
  markers: MapMarker<T>[],
  width: number,
  height: number,
  alignAll = false,
  grid?: { x: number; y: number },
): MapMarker<T>[] {
  const placed: MapMarker<T>[] = [];
  const fits = (x: number, y: number) =>
    x >= MARKER_RADIUS &&
    y >= MARKER_RADIUS &&
    x <= width - MARKER_RADIUS &&
    y <= height - MARKER_RADIUS &&
    placed.every(
      (pin) => Math.abs(pin.x - x) >= 2 * MARKER_RADIUS || Math.abs(pin.y - y) >= 2 * MARKER_RADIUS,
    );

  const columns = Math.floor((width - (grid?.x ?? 0)) / MARKER_SIZE);
  const rows = Math.floor((height - (grid?.y ?? 0)) / MARKER_SIZE);
  // Half-pixel origins keep adjacent grid cells exactly MARKER_SIZE apart on fractional layouts.
  const firstX = (grid?.x ?? Math.floor(width % MARKER_SIZE) / 2) + MARKER_RADIUS;
  const firstY = (grid?.y ?? Math.floor(height % MARKER_SIZE) / 2) + MARKER_RADIUS;
  // An off-grid marker can block up to four cells. Record them once instead of
  // comparing every candidate cell with all previously placed markers.
  const blocked: boolean[] = [];
  function place(pin: MapMarker<T>) {
    placed.push(pin);
    const left = Math.floor((pin.x - firstX) / MARKER_SIZE);
    const top = Math.floor((pin.y - firstY) / MARKER_SIZE);
    for (let col = left; col <= left + 1; col++) {
      if (col < 0 || col >= columns || Math.abs(firstX + col * MARKER_SIZE - pin.x) >= MARKER_SIZE)
        continue;
      for (let row = top; row <= top + 1; row++) {
        if (row >= 0 && row < rows && Math.abs(firstY + row * MARKER_SIZE - pin.y) < MARKER_SIZE)
          blocked[col * rows + row] = true;
      }
    }
  }
  for (const marker of markers) {
    if (!alignAll && fits(marker.x, marker.y)) {
      place(marker);
      continue;
    }
    let bestX = marker.x,
      bestY = marker.y;
    let closest = Infinity;
    for (let col = 0; col < columns; col++) {
      for (let row = 0; row < rows; row++) {
        const x = firstX + col * MARKER_SIZE;
        const y = firstY + row * MARKER_SIZE;
        const distance = (x - marker.x) ** 2 + (y - marker.y) ** 2;
        if (distance < closest && !blocked[col * rows + row]) {
          bestX = x;
          bestY = y;
          closest = distance;
        }
      }
    }
    // An off-grid pin can straddle several cells. Repack only when that blocks a salon.
    if (closest === Infinity && !alignAll && markers.length <= columns * rows)
      return separateMarkers(markers, width, height, true, grid);
    place(closest === Infinity ? marker : { ...marker, x: bestX, y: bestY });
  }
  return placed;
}

/** Where the map looks: its middle in Web Mercator pixels at zoom 0, and a whole zoom level. */
export interface MapCamera {
  x: number;
  y: number;
  zoom: number;
}

export interface MapView<T> {
  zoom: number;
  camera: MapCamera;
  tiles: MapTile[];
  markers: MapMarker<T>[];
}

function tilesAt(left: number, top: number, width: number, height: number, zoom: number) {
  const world = 2 ** zoom;
  const tiles: MapTile[] = [];
  for (let x = Math.floor(left / TILE_SIZE); x < Math.ceil((left + width) / TILE_SIZE); x++) {
    for (let y = Math.floor(top / TILE_SIZE); y < Math.ceil((top + height) / TILE_SIZE); y++) {
      if (y < 0 || y >= world) continue;
      const wrapped = ((x % world) + world) % world;
      tiles.push({
        key: `${zoom}/${x}/${y}`,
        x: x * TILE_SIZE - left,
        y: y * TILE_SIZE - top,
        url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${y}.png`,
      });
    }
  }
  return tiles;
}

/**
 * The closest zoom (at most street level, 16) that shows every point inside `width` × `height`
 * with `margin` pixels free at the edges; its tiles and where each point lands. Without points —
 * the whole country (Poland) and no markers; null before the map has a size.
 * `include` widens the view to one more point without drawing a marker for it.
 */
export function mapLayout<T extends MapPoint>(
  points: T[],
  width: number,
  height: number,
  margin = 32,
  fixedZoom?: number,
  include?: MapPoint | null,
): MapView<T> | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const located = points.filter(hasCoordinates);
  if (located.length === 0) {
    // Task 191: no salon has marked its place — the map still shows the country, without markers.
    const empty = mapLayout([FALLBACK_CENTER], width, height, margin, FALLBACK_ZOOM);
    return empty && { ...empty, markers: [] };
  }
  const pointsAtZero = located.map((item) => ({ item, ...project(item, 0) }));
  const bounds = [
    ...pointsAtZero,
    ...(include && hasCoordinates(include) ? [project(include, 0)] : []),
  ];
  const xs = bounds.map((p) => p.x).sort((a, b) => a - b);
  // Cut the circular longitude axis in its largest empty gap.
  let west = xs[0]!;
  let largestGap = west + TILE_SIZE - xs[xs.length - 1]!;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i]! - xs[i - 1]!;
    if (gap > largestGap) {
      west = xs[i]!;
      largestGap = gap;
    }
  }
  let east = west;
  let north = Infinity;
  let south = -Infinity;
  for (const point of bounds) {
    if (point.x < west) point.x += TILE_SIZE;
    east = Math.max(east, point.x);
    north = Math.min(north, point.y);
    south = Math.max(south, point.y);
  }
  let zoom = fixedZoom ?? 16;
  if (fixedZoom === undefined) {
    while (
      zoom > 0 &&
      ((east - west) * 2 ** zoom > width - 2 * margin ||
        (south - north) * 2 ** zoom > height - 2 * margin)
    )
      zoom--;
  }
  const world = 2 ** zoom;
  const camera = { x: (west + east) / 2, y: (north + south) / 2, zoom };
  const left = camera.x * world - width / 2;
  const top = camera.y * world - height / 2;
  return {
    zoom,
    camera,
    tiles: tilesAt(left, top, width, height, zoom),
    markers: separateMarkers(
      pointsAtZero.map(({ item, x, y }) => ({ item, x: x * world - left, y: y * world - top })),
      width,
      height,
    ),
  };
}

export const MIN_ZOOM = 3;
export const MAX_ZOOM = 18;
/** Extra map drawn around the visible part, so a drag never uncovers an empty edge. */
export const MAP_PAD = TILE_SIZE;

/** A finger movement in pixels from the middle of the map: `x`, `y` shift it, `scale` zooms it. */
export interface MapShift {
  x: number;
  y: number;
  scale: number;
}

const clampZoom = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

/** The camera after a finger movement; zoom settles on the nearest sharp level. */
export function moveCamera(camera: MapCamera, shift: MapShift): MapCamera {
  const pixels = 2 ** camera.zoom * shift.scale;
  const x = camera.x - shift.x / pixels;
  return {
    x: ((x % TILE_SIZE) + TILE_SIZE) % TILE_SIZE,
    y: Math.max(0, Math.min(TILE_SIZE, camera.y - shift.y / pixels)),
    zoom: clampZoom(Math.round(camera.zoom + Math.log2(shift.scale))),
  };
}

export function zoomCamera(camera: MapCamera, step: number): MapCamera {
  return { ...camera, zoom: clampZoom(camera.zoom + step) };
}

export function cameraAt(point: MapPoint, zoom: number): MapCamera {
  return { ...project(point, 0), zoom: clampZoom(zoom) };
}

/** Where a point lands on a `width` × `height` map; the short way round the 180° meridian. */
export function pointOnMap(point: MapPoint, camera: MapCamera, width: number, height: number) {
  const world = 2 ** camera.zoom;
  const { x, y } = project(point, 0);
  let dx = x - camera.x;
  if (dx > TILE_SIZE / 2) dx -= TILE_SIZE;
  else if (dx < -TILE_SIZE / 2) dx += TILE_SIZE;
  return { x: width / 2 + dx * world, y: height / 2 + (y - camera.y) * world };
}

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** The ground under a part of the screen: `top` and `bottom` pixels of the map are covered. */
export function boundsOf(
  camera: MapCamera,
  width: number,
  height: number,
  covered: { top: number; bottom: number } = { top: 0, bottom: 0 },
): MapBounds {
  const world = 2 ** camera.zoom;
  const latitude = (y: number) => {
    const at = Math.max(0, Math.min(1, y / TILE_SIZE));
    return (Math.atan(Math.sinh(Math.PI * (1 - 2 * at))) * 180) / Math.PI;
  };
  // A view across the 180° meridian or of the whole world stays within its edges.
  const longitude = (x: number) => Math.max(-180, Math.min(180, (x / TILE_SIZE) * 360 - 180));
  const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
  return {
    north: round(latitude(camera.y + (covered.top - height / 2) / world)),
    south: round(latitude(camera.y + (height / 2 - covered.bottom) / world)),
    west: round(longitude(camera.x - width / 2 / world)),
    east: round(longitude(camera.x + width / 2 / world)),
  };
}

/** The camera that shows every point in the part of the map that nothing covers. */
export function fitCamera(
  points: MapPoint[],
  width: number,
  height: number,
  covered: { top: number; bottom: number },
  include?: MapPoint | null,
): MapCamera | null {
  // Very large text may leave no free part: the points then stand in the middle.
  const free = height - covered.top - covered.bottom;
  const enough = free >= 120;
  const view = mapLayout(points, width, enough ? free : height, 48, undefined, include);
  if (!view) return null;
  const { camera } = view;
  if (!enough) return camera;
  return { ...camera, y: camera.y - (covered.top - covered.bottom) / 2 / 2 ** camera.zoom };
}

/**
 * Pills with a time or a price stand where their salons are. One that would cover another moves
 * beside it; without room there it waits for a closer look (`hidden`).
 */
export function placePills<T extends MapPoint>(
  items: T[],
  camera: MapCamera,
  width: number,
  height: number,
  size: { width: number; height: number },
  /** Placed first, so that it never disappears. */
  first?: T,
): { placed: MapMarker<T>[]; hidden: number } {
  const placed: MapMarker<T>[] = [];
  let hidden = 0;
  const free = (x: number, y: number) =>
    placed.every(
      (pill) => Math.abs(pill.x - x) >= size.width || Math.abs(pill.y - y) >= size.height,
    );
  const order = first ? [first, ...items.filter((item) => item !== first)] : items;
  for (const item of order.filter(hasCoordinates)) {
    const { x, y } = pointOnMap(item, camera, width, height);
    if (x < -MAP_PAD || y < -MAP_PAD || x > width + MAP_PAD || y > height + MAP_PAD) continue;
    const spot = [
      [0, 0],
      [0, -1],
      [0, 1],
      [1, 0],
      [-1, 0],
      [0, -2],
      [0, 2],
    ].find(([dx, dy]) => free(x + dx! * size.width, y + dy! * size.height));
    if (spot) placed.push({ item, x: x + spot[0]! * size.width, y: y + spot[1]! * size.height });
    else hidden++;
  }
  return { placed, hidden };
}

/** The tiles and pins for a camera the client moved, with MAP_PAD drawn around the visible part. */
export function cameraLayout<T extends MapPoint>(
  points: T[],
  width: number,
  height: number,
  camera: MapCamera,
): MapView<T> | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const world = 2 ** camera.zoom;
  const w = width + 2 * MAP_PAD;
  const h = height + 2 * MAP_PAD;
  const left = camera.x * world - w / 2;
  const top = camera.y * world - h / 2;
  const markers = points
    .filter(hasCoordinates)
    .map((item) => ({ item, ...pointOnMap(item, camera, w, h) }))
    .filter(({ x, y }) => x >= 0 && y >= 0 && x <= w && y <= h);
  // The grid for overlapping pins is fixed to the ground: pins must not jump while the map moves.
  const step = (offset: number) => ((-offset % MARKER_SIZE) + MARKER_SIZE) % MARKER_SIZE;
  return {
    zoom: camera.zoom,
    camera,
    tiles: tilesAt(left, top, w, h, camera.zoom).map((tile) => ({
      ...tile,
      x: tile.x - MAP_PAD,
      y: tile.y - MAP_PAD,
    })),
    markers: separateMarkers(markers, w, h, false, { x: step(left), y: step(top) }).map(
      (marker) => ({ ...marker, x: marker.x - MAP_PAD, y: marker.y - MAP_PAD }),
    ),
  };
}

/** Flags and short codes of the languages on the map's chips ("🇺🇦 UA (12)"). */
export const LANGUAGE_CHIP: Record<'pl' | 'uk' | 'ru' | 'be' | 'en', string> = {
  pl: '🇵🇱 PL',
  uk: '🇺🇦 UA',
  ru: '🇷🇺 RU',
  be: '🇧🇾 BY',
  en: '🇬🇧 EN',
};
