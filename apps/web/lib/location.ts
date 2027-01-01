/**
 * Task 180b: "W pobliżu" — where the client is, asked only when they tap it. Uses the browser's
 * geolocation; null when there is none, the
 * client refuses or it takes too long (then the client types a city instead).
 */
import { fill } from './i18n/languages';
import { isUsTimeZone } from './us';

export type Place = { latitude: number; longitude: number };

type Geolocation = {
  getCurrentPosition(
    ok: (position: { coords: Place }) => void,
    fail: (error: unknown) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
};

export function locate(
  geolocation: Geolocation | undefined = (
    globalThis as { navigator?: { geolocation?: Geolocation } }
  ).navigator?.geolocation,
  timeoutMs = 10_000,
): Promise<Place | null> {
  if (!geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      geolocation.getCurrentPosition(
        ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 5 * 60_000 },
      );
    } catch {
      resolve(null);
    }
  });
}

/** "1,2" — kilometres, one decimal below 10 km, as the language writes numbers. */
export function formatKm(km: number, localeTag: string): string {
  const digits = km < 10 ? 1 : 0;
  return new Intl.NumberFormat(localeTag, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(km);
}

/** The short name of a mile where "mi" would be unreadable. */
const MILES: Record<string, (whole: boolean) => string> = {
  ru: (whole) => (whole ? 'миль' : 'мили'),
  uk: (whole) => (whole ? 'миль' : 'милі'),
  bg: () => 'мили',
};

/**
 * "1,2 km od Ciebie" from the language's "{km} km od Ciebie"; near a salon in the USA the same
 * sentence in miles: "0.4 mi from you".
 */
export function distanceText(
  text: string,
  km: number,
  localeTag: string,
  timeZone: string | null | undefined,
): string {
  if (!isUsTimeZone(timeZone)) return fill(text, { km: formatKm(km, localeTag) });
  const miles = km * 0.621371;
  const unit = MILES[localeTag.slice(0, 2)]?.(miles >= 10) ?? 'mi';
  return fill(text.replace(/\{km\}\s*(km|км|χλμ\.)/, `{km} ${unit}`), {
    km: formatKm(miles, localeTag),
  });
}

/** The stars of a salon's card ("4,5"); null without reviews. */
export function formatRating(
  salon: { rating: number | null; reviewCount: number },
  localeTag: string,
): string | null {
  if (salon.rating === null || salon.reviewCount === 0) return null;
  return new Intl.NumberFormat(localeTag, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(salon.rating);
}
