import type { DirectorySalon, Locale, PublicLocation } from './api';
import type { Place } from './location';
import { formatPrice, LOCALE_TAGS } from './format';
import { fill, type Dictionary } from './i18n';
import { clockText, usAddress, weekDays, type SalonAddress } from './us';

/** Formatting and grouping for the catalogue and the salon page — no React Native here. */

/** Lower case, without Polish/other accents: "Łódź" → "lodz". */
export function plain(text: string): string {
  return text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

/** Salons whose name, city or address contain every word typed (accents do not matter). */
export function filterSalons(items: DirectorySalon[], query: string): DirectorySalon[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((s) => {
    if (!s) return false;
    const text = plain([s.name, s.city, s.addressLine, s.state, s.postalCode].join(' '));
    return words.every((w) => text.includes(w));
  });
}

/** The directory searches and sorts before paginating, including salons without a map pin. */
export function catalogSearch(query: string, openNow: boolean, near: Place | null) {
  return { q: query.trim() || undefined, openNow, near: near ?? undefined };
}

/** "45 min", "1 h 15 min" — `h` and `min` come from the dictionary. */
export function durationText(minutes: number, units: { h: string; min: string }): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} ${units.min}`;
  return m === 0 ? `${h} ${units.h}` : `${h} ${units.h} ${m} ${units.min}`;
}

export type ServiceGroup = {
  id: string | null;
  name: string | null;
  services: PublicLocation['services'];
};

/**
 * Price list in the salon's order of groups; services without a group come last. `preferred` are
 * the services of the specialist whose link was opened: they and their groups are listed first.
 */
export function serviceGroups(
  salon: Pick<PublicLocation, 'services' | 'categories'>,
  preferred: string[] = [],
): ServiceGroup[] {
  const groups = new Map<string, ServiceGroup>();
  for (const category of salon.categories ?? []) {
    if (!category?.id) continue;
    const { id, name } = category;
    groups.set(id, { id, name, services: [] });
  }
  const other: ServiceGroup = { id: null, name: null, services: [] };
  for (const service of salon.services ?? []) {
    if (!service?.id) continue;
    const { categoryId } = service;
    const group = categoryId == null ? other : (groups.get(categoryId) ?? other);
    group.services.push(service);
  }
  const list = [...groups.values(), other].filter((group) => group.services.length > 0);
  if (!preferred.length) return list;
  const later = (service: { id: string }) => Number(!preferred.includes(service.id));
  for (const group of list) group.services.sort((a, b) => later(a) - later(b));
  return list.sort((a, b) => later(a.services[0]!) - later(b.services[0]!));
}

export function weekdayName(weekday: number, locale: Locale): string {
  // 2024-01-01 was a Monday (ISO weekday 1).
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(Date.UTC(2024, 0, weekday)),
  );
}

/**
 * Monday…Sunday: "09:00–18:00", "09:00–13:00, 14:00–18:00" or null when closed. In the USA the
 * week starts on Sunday: "9:00 AM–6:00 PM".
 */
export function openingRows(
  salon: Pick<PublicLocation, 'openingHours'> & { timezone?: string },
  locale: Locale,
): { weekday: number; name: string; hours: string | null }[] {
  const clock = (time: string) => clockText(time, locale, salon.timezone);
  return weekDays(salon.timezone).map((weekday) => {
    const day = salon.openingHours?.find((d) => d?.weekday === weekday);
    const intervals = completeIntervals(day?.intervals);
    const hours = intervals.length
      ? intervals.map((i) => `${clock(i.start)}–${clock(i.end)}`).join(', ')
      : null;
    return { weekday, name: weekdayName(weekday, locale), hours };
  });
}

/** "ul. Józefa Bema 91, 01-233 Warszawa"; "123 Main St, Austin, TX 78701" in the USA. */
export function addressText(s: SalonAddress): string {
  const american = usAddress(s);
  if (american) return american;
  const place = [s.postalCode?.trim(), s.city?.trim()].filter(Boolean).join(' ');
  return [s.addressLine?.trim(), place].filter(Boolean).join(', ');
}

/**
 * Task 359: "Jak dojechać" — directions to the salon in the phone's maps, free and without a
 * key: Apple Maps on an iPhone, Google Maps elsewhere (its app on Android, the site in a
 * browser). The salon's name goes with the address, so the maps find the right door.
 */
export function directionsUrl(
  s: SalonAddress & { name: string },
  platform: 'ios' | 'android' | 'web' | string,
): string {
  const destination = encodeURIComponent(
    [s.name?.trim(), addressText(s)].filter(Boolean).join(', '),
  );
  return platform === 'ios'
    ? `https://maps.apple.com/?daddr=${destination}`
    : `https://www.google.com/maps/dir/?api=1&destination=${destination}`;
}

/**
 * The price on a salon of the catalogue: the cheapest service, or the service the client's own
 * words name — then with its name, so that "from 50 zł" is never the price of something else.
 */
export function salonPriceText(
  s: Pick<DirectorySalon, 'priceFromGrosze' | 'currency' | 'priceServiceName'>,
  t: Dictionary,
  locale: Locale,
): string | null {
  if (s.priceFromGrosze == null) return null;
  const price = formatPrice(s.priceFromGrosze, s.currency, locale);
  if (price === '—') return null;
  return s.priceServiceName
    ? `${s.priceServiceName} · ${fill(t.book.priceFrom, { price })}`
    : fill(t.catalog.priceFrom, { price });
}

/** The specialist's trades, main one first, in the person's language (custom name last). */
export function specialtyText(
  staff: Pick<PublicLocation['staff'][number], 'specialties' | 'customSpecialty'>,
  names: Record<PublicLocation['staff'][number]['specialties'][number], string>,
): string {
  const list = (staff.specialties ?? []).map((s) => names[s]).filter(Boolean);
  const custom = staff.customSpecialty?.trim();
  if (custom) list.push(custom);
  return list.join(' · ');
}

interface Interval {
  start: string;
  end: string;
}

const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// Overnight shifts are split at midnight. Only the closing endpoint can be 24:00.
export function isValidInterval(interval: Interval) {
  return (
    typeof interval?.start === 'string' &&
    typeof interval.end === 'string' &&
    clockPattern.test(interval.start) &&
    (interval.end === '24:00' || clockPattern.test(interval.end)) &&
    interval.start < interval.end
  );
}

function completeIntervals(intervals?: Interval[]): Interval[] {
  return Array.isArray(intervals) ? intervals.filter(isValidInterval) : [];
}

/** Task 362: the salon now — "Otwarte · do 20:00", "Zamknięte · otwarcie o 10:00" and so on. */
export type OpenStatus =
  | { kind: 'open'; until: string }
  | { kind: 'opensToday'; at: string }
  | { kind: 'opensLater'; inDays: number; weekday: number; at: string }
  | { kind: 'closed' };

const clockMinutes = (clock: string) => {
  const [h, m] = clock.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** Local date, ISO weekday and minutes after midnight of an instant in a time zone. */
export function salonNow(
  instant: number,
  timeZone: string,
): { date: string; weekday: number; minute: number } {
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(instant))) {
    p[part.type] = part.value;
  }
  const date = `${p.year}-${p.month}-${p.day}`;
  const weekday = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return { date, weekday, minute: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/**
 * Task 362: today's real hours come from the API (special days, vacations and salon-wide
 * blocks included); the next days — from the weekly table. Same logic as the web's
 * lib/open-status.ts.
 */
export function openStatus(
  salon: Pick<PublicLocation, 'openingHours' | 'todayHours'>,
  now: { date: string; weekday: number; minute: number },
): OpenStatus {
  const weekdayHours = (weekday: number) =>
    salon.openingHours?.find((d) => d?.weekday === weekday)?.intervals ?? [];
  const sorted = (list: Interval[]) =>
    completeIntervals(list).sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
  // An explicit empty list overrides the weekly schedule on a day off.
  const today = salon.todayHours?.date === now.date ? salon.todayHours.intervals : undefined;
  const hours = sorted(today ?? weekdayHours(now.weekday));
  const current = hours.find(
    (i) => clockMinutes(i.start) <= now.minute && now.minute < clockMinutes(i.end),
  );
  if (current) {
    // Hours that continue without a break (one specialist until 14:00, the next from 14:00).
    let until = current.end;
    for (const i of hours) {
      if (clockMinutes(i.start) <= clockMinutes(until) && clockMinutes(i.end) > clockMinutes(until))
        until = i.end;
    }
    return { kind: 'open', until };
  }
  const later = hours.find((i) => clockMinutes(i.start) > now.minute);
  if (later) return { kind: 'opensToday', at: later.start };
  for (let inDays = 1; inDays <= 7; inDays++) {
    const weekday = ((now.weekday - 1 + inDays) % 7) + 1;
    const first = sorted(weekdayHours(weekday))[0];
    if (first) return { kind: 'opensLater', inDays, weekday, at: first.start };
  }
  return { kind: 'closed' };
}

/** The status as a line for the salon page, in the person's language. */
export function openStatusText(
  status: OpenStatus,
  t: {
    openUntil: string;
    openUntilMidnight: string;
    opensToday: string;
    opensLater: string;
    tomorrow: string;
    closedNow: string;
  },
  locale: Locale,
  timeZone?: string | null,
): string {
  const clock = (time: string) => clockText(time, locale, timeZone);
  switch (status.kind) {
    case 'open':
      return status.until === '24:00'
        ? t.openUntilMidnight
        : fill(t.openUntil, { time: clock(status.until) });
    case 'opensToday':
      return fill(t.opensToday, { time: clock(status.at) });
    case 'opensLater':
      return fill(t.opensLater, {
        day: status.inDays === 1 ? t.tomorrow : weekdayName(status.weekday, locale),
        time: clock(status.at),
      });
    case 'closed':
      return t.closedNow;
  }
}

/** Neighbours farther than this are not "nearby" (as on the site's salon page, task 400). */
export const NEARBY_KM = 30;

/** Task 401: the neighbours worth showing — with a place on the map, within 30 km. */
export function nearbyOnly<T extends Pick<DirectorySalon, 'distanceKm'>>(salons: T[]): T[] {
  return salons.filter(
    (s) => typeof s?.distanceKm === 'number' && s.distanceKm >= 0 && s.distanceKm <= NEARBY_KM,
  );
}
