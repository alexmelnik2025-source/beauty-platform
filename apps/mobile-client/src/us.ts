import type { Locale } from './api';

/**
 * Salons in the USA (owner's "yes" of 01.01.2027). One rule for the whole app: American formatting
 * follows the SALON's time zone, never the language alone. English becomes en-US and Spanish es-US
 * (3:30 PM, Jan 5); every other language keeps its own habits, also for a US salon. Values sent to
 * the API stay "HH:MM" and ISO weekdays. Same rules as apps/web/lib/us.ts. No React Native here.
 */

/** The time zones a US salon can choose. */
export const US_TIME_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
] as const;
export type UsTimeZone = (typeof US_TIME_ZONES)[number];

/** Other US zones of a phone (also under their old names) → the one a salon can choose. */
const US_ALIASES: Record<string, UsTimeZone> = {
  'America/Detroit': 'America/New_York',
  'America/Indianapolis': 'America/New_York',
  'America/Fort_Wayne': 'America/New_York',
  'America/Louisville': 'America/New_York',
  'America/Indiana/Knox': 'America/Chicago',
  'America/Indiana/Tell_City': 'America/Chicago',
  'America/Knox_IN': 'America/Chicago',
  'America/Menominee': 'America/Chicago',
  'America/Boise': 'America/Denver',
  'America/Shiprock': 'America/Denver',
  'America/Juneau': 'America/Anchorage',
  'America/Sitka': 'America/Anchorage',
  'America/Nome': 'America/Anchorage',
  'America/Metlakatla': 'America/Anchorage',
  'America/Yakutat': 'America/Anchorage',
  'America/Adak': 'Pacific/Honolulu',
};

/** "America/New_York" for America/Detroit; null outside the USA. */
export function usTimeZone(timeZone: string | null | undefined): UsTimeZone | null {
  if (typeof timeZone !== 'string') return null;
  const own = US_TIME_ZONES.find((zone) => zone === timeZone);
  if (own) return own;
  if (Object.hasOwn(US_ALIASES, timeZone)) return US_ALIASES[timeZone]!;
  if (/^America\/(Indiana|Kentucky)\//.test(timeZone)) return 'America/New_York';
  if (timeZone.startsWith('America/North_Dakota/')) return 'America/Chicago';
  return null;
}

export function isUsTimeZone(timeZone: string | null | undefined): boolean {
  return usTimeZone(timeZone) !== null;
}

/** The phone's own time zone — only where there is no salon at all. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The American BCP 47 tag for this salon; null = the language's usual one (LOCALE_TAGS). */
export function usTag(
  locale: Locale,
  timeZone: string | null | undefined = deviceTimeZone(),
): 'en-US' | 'es-US' | null {
  if ((locale !== 'en' && locale !== 'es') || !isUsTimeZone(timeZone)) return null;
  return locale === 'en' ? 'en-US' : 'es-US';
}

/** "15:30" → "3:30 PM" at a US salon in English or Spanish; the same text otherwise. */
export function clockText(time: string, locale: Locale, timeZone?: string | null): string {
  const match = typeof time === 'string' && /^(\d{2}):(\d{2})$/.exec(time);
  const tag = match && usTag(locale, timeZone);
  if (!match || !tag) return time;
  const hour = Number(match[1]) % 24;
  const half = tag === 'es-US' ? ['a.m.', 'p.m.'] : ['AM', 'PM'];
  return `${hour % 12 || 12}:${match[2]} ${half[hour < 12 ? 0 : 1]}`;
}

/** ISO weekdays (1 = Monday) in the order of a calendar: a US week starts on Sunday. */
export function weekDays(timeZone: string | null | undefined): number[] {
  return isUsTimeZone(timeZone) ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
}

/**
 * The parts of a salon's address; the shop's answers carry no `state`.
 */
export interface SalonAddress {
  addressLine?: string;
  postalCode?: string;
  city?: string;
  state?: string | null;
}

const trimmed = (part: unknown) => (typeof part === 'string' ? part.trim() : '');

/** "123 Main St, Austin, TX 78701"; null for an address without a US state. */
export function usAddress(salon: SalonAddress): string | null {
  const state = trimmed(salon?.state);
  if (!state) return null;
  const region = [state, trimmed(salon.postalCode)].filter(Boolean).join(' ');
  return [trimmed(salon.addressLine), trimmed(salon.city), region].filter(Boolean).join(', ');
}

/** Some entries of a set of words: a renamed or removed key does not compile. */
export type WordChanges<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]?: WordChanges<T[K]> }
      : T;

/**
 * American English and Spanish ("canceled", "tarjeta de regalo") are variants of `en` and `es`,
 * not languages of their own. The app takes them on a phone in the USA, for every screen: one
 * screen often shows several salons. The words are chosen once, when the app starts.
 */
export function americanWords<T>(
  words: T,
  changes: NoInfer<WordChanges<T>>,
  timeZone: string | null = deviceTimeZone(),
): T {
  if (!isUsTimeZone(timeZone)) return words;
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes))
    return changes as T;
  const result = { ...words };
  for (const key of Object.keys(changes) as (keyof T)[])
    result[key] = americanWords(
      words[key],
      (changes as { [K in keyof T]: WordChanges<T[K]> })[key],
      timeZone,
    );
  return result;
}
