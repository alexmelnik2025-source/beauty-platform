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

  const columns = Math.floor(width / MARKER_SIZE);
  const rows = Math.floor(height / MARKER_SIZE);
  // Half-pixel origins keep adjacent grid cells exactly MARKER_SIZE apart on fractional layouts.
  const firstX = Math.floor(width % MARKER_SIZE) / 2 + MARKER_RADIUS;
  const firstY = Math.floor(height % MARKER_SIZE) / 2 + MARKER_RADIUS;
  for (const marker of markers) {
    if (!alignAll && fits(marker.x, marker.y)) {
      placed.push(marker);
      continue;
    }
    let best = marker;
    let closest = Infinity;
    for (let col = 0; col < columns; col++) {
      for (let row = 0; row < rows; row++) {
        const x = firstX + col * MARKER_SIZE;
        const y = firstY + row * MARKER_SIZE;
        const distance = (x - marker.x) ** 2 + (y - marker.y) ** 2;
        if (distance < closest && fits(x, y)) {
          best = { ...marker, x, y };
          closest = distance;
        }
      }
    }
    // An off-grid pin can straddle several cells. Repack only when that blocks a salon.
    if (closest === Infinity && !alignAll && markers.length <= columns * rows)
      return separateMarkers(markers, width, height, true);
    placed.push(best);
  }
  return placed;
}

/**
 * The closest zoom (at most street level, 16) that shows every point inside `width` × `height`
 * with `margin` pixels free at the edges; its tiles and where each point lands. Without points —
 * the whole country (Poland) and no markers; null before the map has a size.
 */
export function mapLayout<T extends MapPoint>(
  points: T[],
  width: number,
  height: number,
  margin = 32,
  fixedZoom?: number,
): { zoom: number; tiles: MapTile[]; markers: MapMarker<T>[] } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const located = points.filter(hasCoordinates);
  if (located.length === 0) {
    // Task 191: no salon has marked its place — the map still shows the country, without markers.
    const empty = mapLayout([FALLBACK_CENTER], width, height, margin, FALLBACK_ZOOM);
    return empty && { ...empty, markers: [] };
  }
  const pointsAtZero = located.map((item) => ({ item, ...project(item, 0) }));
  const xs = pointsAtZero.map((p) => p.x).sort((a, b) => a - b);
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
  for (const point of pointsAtZero) {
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
  const left = ((west + east) / 2) * world - width / 2;
  const top = ((north + south) / 2) * world - height / 2;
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
  return {
    zoom,
    tiles,
    markers: separateMarkers(
      pointsAtZero.map(({ item, x, y }) => ({ item, x: x * world - left, y: y * world - top })),
      width,
      height,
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
