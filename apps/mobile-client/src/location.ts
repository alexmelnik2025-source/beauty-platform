import { nearbyOnly } from './salon';

/**
 * Task 180b: "W pobliżu" — where the client is, asked only when they tap it. Uses the standard
 * geolocation of the web build and of phones that provide it; null when there is none, the
 * client refuses or it takes too long (then the client types a city instead).
 */
export type Place = { latitude: number; longitude: number };

export function hasCoordinates<T extends { latitude: number | null; longitude: number | null }>(
  point: T,
): point is T & Place {
  return (
    typeof point?.latitude === 'number' &&
    Math.abs(point.latitude) <= 90 &&
    typeof point.longitude === 'number' &&
    Math.abs(point.longitude) <= 180
  );
}

type Geolocation = {
  getCurrentPosition(
    ok: (position: { coords: Place }) => void,
    fail: (error: unknown) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
};

// Repeated taps join the active lookup and its deadline. New attempts start fresh after it settles.
const pending = new WeakMap<Geolocation, Map<number, Promise<Place | null>>>();

export function locate(geolocation?: Geolocation, timeoutMs = 10_000): Promise<Place | null> {
  let provider: Geolocation | undefined;
  try {
    provider =
      geolocation ??
      (globalThis as { navigator?: { geolocation?: Geolocation } }).navigator?.geolocation;
  } catch {
    return Promise.resolve(null);
  }
  if (!provider) return Promise.resolve(null);
  const requests = pending.get(provider) ?? new Map<number, Promise<Place | null>>();
  const active = requests.get(timeoutMs);
  if (active) return active;

  const request = new Promise<Place | null>((resolve) => {
    // The provider's timeout starts after the user has answered the permission prompt.
    const deadline = performance.now() + timeoutMs;
    const timer = setTimeout(() => resolve(null), timeoutMs);
    const finish = (place: Place | null) => {
      clearTimeout(timer);
      // On resume, a queued position can arrive before the overdue timer runs.
      resolve(performance.now() >= deadline ? null : place);
    };
    try {
      provider.getCurrentPosition(
        (position) => {
          // The callback can run after getCurrentPosition has returned.
          try {
            const { latitude, longitude } = position.coords;
            const place = { latitude, longitude };
            finish(hasCoordinates(place) ? place : null);
          } catch {
            finish(null);
          }
        },
        () => finish(null),
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 5 * 60_000 },
      );
    } catch {
      finish(null);
    }
  }).finally(() => requests.delete(timeoutMs));
  requests.set(timeoutMs, request);
  pending.set(provider, requests);
  return request;
}

/** The nearest eligible neighbours first, retaining directory order for equal distances. */
export function nearestSalons<T extends { distanceKm: number | null }>(
  salons: T[],
  limit: number,
): T[] {
  return nearbyOnly(salons)
    .sort((a, b) => a.distanceKm! - b.distanceKm!)
    .slice(0, limit);
}

/** Straight-line distance between two places, as the server counts it for the list of salons. */
export function distanceKm(from: Place, to: Place): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const half = (a: number, b: number) => Math.sin(radians(b - a) / 2) ** 2;
  const chord =
    half(from.latitude, to.latitude) +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      half(from.longitude, to.longitude);
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(chord)));
}
