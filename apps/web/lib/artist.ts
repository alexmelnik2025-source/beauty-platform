import type { PublicLocation } from './types';

/**
 * The public page of one specialist (owner 02.01.2027): /{locale}/b/{salon}/{specialist}, where a
 * specialist's own link and QR code lead. What the page needs is described here and read from the
 * server only in ./artist-data.ts.
 */

export type Artist = PublicLocation['staff'][number];
type Service = PublicLocation['services'][number];

/** The nearest free times of one service: a few starts of the first day that has any. */
export interface NearestTimes {
  service: Service;
  /** YYYY-MM-DD at the salon. */
  date: string;
  times: { start: string; time: string; discountPercent: number | null }[];
}

/** Somebody to book with, and their nearest times. */
export interface Bookable {
  artist: Artist;
  service: Service | undefined;
  nearest: NearestTimes | null;
}

export interface ArtistView {
  kind: 'artist';
  salon: PublicLocation;
  artist: Artist;
  services: Service[];
  /** null: no free time; undefined: it could not be read, the page simply does without it. */
  nearest: NearestTimes | null | undefined;
  /** Today at the salon when the page was made. */
  today: string;
}

/** A specialist who no longer takes bookings here: the salon's other specialists instead. */
export interface GoneView {
  kind: 'gone';
  salon: PublicLocation;
  /** The one who left: a booking from their old link still counts as coming from it. */
  artist: { id: string; displayName: string };
  others: Bookable[];
  today: string;
}

/** The address of a specialist's page after the language. */
export const artistPage = (slug: string, artist: { id: string }) => `b/${slug}/${artist.id}`;

/** How many times are offered on the page. */
export const TIMES_SHOWN = 3;
/** How far the page looks for a free time: as far as the booking does. */
export const DAYS_AHEAD = 21;

/** This specialist's own price and length of a service (tasks 62, 70). */
export function ownOffer(artist: Artist, service: Service) {
  const own = artist.prices.find((p) => p.serviceId === service.id);
  return {
    priceGrosze: own?.priceGrosze ?? service.priceGrosze,
    durationMinutes: own?.durationMinutes ?? service.durationMinutes,
  };
}

/** "1 godz. 20 min", "1 hr 20 min": the length of a visit in the reader's own short units. */
export function lengthText(minutes: number, localeTag: string): string {
  const part = (value: number, unit: 'hour' | 'minute') =>
    new Intl.NumberFormat(localeTag, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return part(rest, 'minute');
  return rest ? `${part(hours, 'hour')} ${part(rest, 'minute')}` : part(hours, 'hour');
}

const shortText = (value: string) => value.trim().replace(/\s+/g, ' ').slice(0, 300);

/** The query of a server page. */
export type PageQuery = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The visitor's own query that goes on with them: where they came from (utm_…), nothing else. */
export function carriedQuery(query: PageQuery): URLSearchParams {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (key.startsWith('utm_') && first(value)) kept.set(key, first(value)!);
  return kept;
}

/**
 * The usual booking of the salon with what is already chosen. Without a service it starts at the
 * services of this specialist (`step=service` says: do not lead back to their page).
 */
export function bookingHref(
  locale: string,
  slug: string,
  chosen: { staffId: string; serviceId?: string; start?: string; codeOf?: string },
  carried: string,
): string {
  const query = new URLSearchParams(carried);
  query.set('staff', chosen.staffId);
  if (chosen.serviceId) query.set('service', chosen.serviceId);
  else query.set('step', 'service');
  if (chosen.serviceId && chosen.start) query.set('start', chosen.start);
  // Somebody else's link was opened (a specialist who left): the visit still counts as theirs.
  if (chosen.codeOf) query.set('code', chosen.codeOf);
  return `/${locale}/b/${slug}?${query.toString()}`;
}

/**
 * Whether a link of the booking page is a specialist's own link (/s/{salon}?staff=…, also from a
 * printed QR code): their page opens first. Links that already chose something go on as before:
 * a service ("book again"), products, a voucher, the window on the salon's own site.
 */
export function opensArtistPage(query: PageQuery): string | null {
  const staff = first(query.staff);
  if (!staff || !/^[0-9a-f-]{36}$/i.test(staff)) return null;
  const chosen = ['service', 'step', 'embed', 'product', 'bon'].some((key) => query[key]);
  return chosen ? null : staff.toLowerCase();
}

/** Title parts and description of the page for search engines and link previews. */
export function artistSummary(salon: PublicLocation, artist: Artist, specialty: string) {
  return {
    title: [artist.displayName, specialty, salon.name].filter(Boolean).join(' · '),
    description: artist.bio?.trim() ? shortText(artist.bio) : null,
    image: artist.photoUrl ?? artist.portfolio?.[0]?.url ?? salon.photos[0]?.url ?? null,
  };
}
