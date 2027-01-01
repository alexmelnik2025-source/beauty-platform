/**
 * Salons in the USA (owner's "yes" of 01.01.2027). One rule for the whole website: American
 * formatting follows the SALON's time zone, never the language alone. English becomes en-US and
 * Spanish es-US (3:30 PM, Jan 5); every other language keeps its own habits, also for a US salon.
 * Values sent to the API stay "HH:MM" and ISO weekdays. Same rules as apps/mobile-client/src/us.ts.
 */
import { LOCALE_TAGS, type Locale } from './i18n/languages';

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

/** Other US zones of a browser (also under their old names) → the one a salon can choose. */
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

/** The reader's own time zone — only where there is no salon at all. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * The BCP 47 tag for dates, times, numbers and money of a salon: LOCALE_TAGS, except en-US and
 * es-US for a salon in the USA. Use it instead of LOCALE_TAGS[locale] wherever a salon is known.
 */
export function salonTag(locale: Locale, timeZone: string | null | undefined): string {
  if (isUsTimeZone(timeZone)) {
    if (locale === 'en') return 'en-US';
    if (locale === 'es') return 'es-US';
  }
  return LOCALE_TAGS[locale];
}

/** Whether a tag from salonTag() reads the 12-hour clock. */
export function isTwelveHour(localeTag: string): boolean {
  return localeTag === 'en-US' || localeTag === 'es-US';
}

/** "15:30" → "3:30 PM" for an American tag; the same text otherwise. "24:00" is midnight. */
export function clockText(time: string, localeTag: string): string {
  const match = isTwelveHour(localeTag) && /^(\d{2}):(\d{2})/.exec(time);
  if (!match) return time;
  const hour = Number(match[1]) % 24;
  const half = localeTag === 'es-US' ? ['a.m.', 'p.m.'] : ['AM', 'PM'];
  return `${hour % 12 || 12}:${match[2]} ${half[hour < 12 ? 0 : 1]}`;
}

/** ISO weekdays (1 = Monday) in the order of a calendar: a US week starts on Sunday. */
export function weekDays(timeZone: string | null | undefined): number[] {
  return isUsTimeZone(timeZone) ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
}

/** The first day (YYYY-MM-DD) of the calendar week with this date, by the salon's country. */
export function weekStart(date: string, timeZone: string | null | undefined): string {
  const day = new Date(`${date}T00:00:00Z`);
  const sunday = day.getUTCDay();
  day.setUTCDate(day.getUTCDate() - (isUsTimeZone(timeZone) ? sunday : (sunday + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** 50 states and DC, with the time zone of most of the state (a suggestion, can be changed). */
export const US_STATES: readonly { code: string; name: string; timeZone: UsTimeZone }[] = [
  { code: 'AL', name: 'Alabama', timeZone: 'America/Chicago' },
  { code: 'AK', name: 'Alaska', timeZone: 'America/Anchorage' },
  { code: 'AZ', name: 'Arizona', timeZone: 'America/Phoenix' },
  { code: 'AR', name: 'Arkansas', timeZone: 'America/Chicago' },
  { code: 'CA', name: 'California', timeZone: 'America/Los_Angeles' },
  { code: 'CO', name: 'Colorado', timeZone: 'America/Denver' },
  { code: 'CT', name: 'Connecticut', timeZone: 'America/New_York' },
  { code: 'DE', name: 'Delaware', timeZone: 'America/New_York' },
  { code: 'DC', name: 'District of Columbia', timeZone: 'America/New_York' },
  { code: 'FL', name: 'Florida', timeZone: 'America/New_York' },
  { code: 'GA', name: 'Georgia', timeZone: 'America/New_York' },
  { code: 'HI', name: 'Hawaii', timeZone: 'Pacific/Honolulu' },
  { code: 'ID', name: 'Idaho', timeZone: 'America/Denver' },
  { code: 'IL', name: 'Illinois', timeZone: 'America/Chicago' },
  { code: 'IN', name: 'Indiana', timeZone: 'America/New_York' },
  { code: 'IA', name: 'Iowa', timeZone: 'America/Chicago' },
  { code: 'KS', name: 'Kansas', timeZone: 'America/Chicago' },
  { code: 'KY', name: 'Kentucky', timeZone: 'America/New_York' },
  { code: 'LA', name: 'Louisiana', timeZone: 'America/Chicago' },
  { code: 'ME', name: 'Maine', timeZone: 'America/New_York' },
  { code: 'MD', name: 'Maryland', timeZone: 'America/New_York' },
  { code: 'MA', name: 'Massachusetts', timeZone: 'America/New_York' },
  { code: 'MI', name: 'Michigan', timeZone: 'America/New_York' },
  { code: 'MN', name: 'Minnesota', timeZone: 'America/Chicago' },
  { code: 'MS', name: 'Mississippi', timeZone: 'America/Chicago' },
  { code: 'MO', name: 'Missouri', timeZone: 'America/Chicago' },
  { code: 'MT', name: 'Montana', timeZone: 'America/Denver' },
  { code: 'NE', name: 'Nebraska', timeZone: 'America/Chicago' },
  { code: 'NV', name: 'Nevada', timeZone: 'America/Los_Angeles' },
  { code: 'NH', name: 'New Hampshire', timeZone: 'America/New_York' },
  { code: 'NJ', name: 'New Jersey', timeZone: 'America/New_York' },
  { code: 'NM', name: 'New Mexico', timeZone: 'America/Denver' },
  { code: 'NY', name: 'New York', timeZone: 'America/New_York' },
  { code: 'NC', name: 'North Carolina', timeZone: 'America/New_York' },
  { code: 'ND', name: 'North Dakota', timeZone: 'America/Chicago' },
  { code: 'OH', name: 'Ohio', timeZone: 'America/New_York' },
  { code: 'OK', name: 'Oklahoma', timeZone: 'America/Chicago' },
  { code: 'OR', name: 'Oregon', timeZone: 'America/Los_Angeles' },
  { code: 'PA', name: 'Pennsylvania', timeZone: 'America/New_York' },
  { code: 'RI', name: 'Rhode Island', timeZone: 'America/New_York' },
  { code: 'SC', name: 'South Carolina', timeZone: 'America/New_York' },
  { code: 'SD', name: 'South Dakota', timeZone: 'America/Chicago' },
  { code: 'TN', name: 'Tennessee', timeZone: 'America/Chicago' },
  { code: 'TX', name: 'Texas', timeZone: 'America/Chicago' },
  { code: 'UT', name: 'Utah', timeZone: 'America/Denver' },
  { code: 'VT', name: 'Vermont', timeZone: 'America/New_York' },
  { code: 'VA', name: 'Virginia', timeZone: 'America/New_York' },
  { code: 'WA', name: 'Washington', timeZone: 'America/Los_Angeles' },
  { code: 'WV', name: 'West Virginia', timeZone: 'America/New_York' },
  { code: 'WI', name: 'Wisconsin', timeZone: 'America/Chicago' },
  { code: 'WY', name: 'Wyoming', timeZone: 'America/Denver' },
];

/**
 * A salon's address. `state` is optional until the generated API types carry it (then it is
 * `state: string | null` of PublicLocation and the others, and this "?" can go).
 */
export interface SalonAddress {
  addressLine: string;
  postalCode?: string;
  city: string;
  state?: string | null;
}

/**
 * "ul. Prosta 1, 00-001 Warszawa", without the postal code when `short`; a US address (the one
 * with a state) always reads "123 Main St, Austin, TX 78701".
 */
export function addressText(salon: SalonAddress, opts?: { short?: boolean }): string {
  const zip = salon.postalCode ?? '';
  if (salon.state) {
    return [salon.addressLine, salon.city, `${salon.state} ${zip}`.trim()]
      .filter(Boolean)
      .join(', ');
  }
  return `${salon.addressLine}, ${opts?.short ? '' : `${zip} `}${salon.city}`;
}
