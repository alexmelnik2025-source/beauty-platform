import type { Locale } from '../generated/prisma/client';

/** What is different about a salon in the USA (owner 01.01.2027). Its time zone says it is there. */

/** 50 states and the District of Columbia. */
export const US_STATES = (
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO ' +
  'MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'
).split(' ');

const US_ZONES =
  /^(America\/(New_York|Detroit|Chicago|Menominee|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Nome|Metlakatla|Yakutat|Adak|(Indiana|Kentucky|North_Dakota)\/\w+)|Pacific\/Honolulu|US\/[\w-]+)$/;

export const isUsTimeZone = (timeZone: string): boolean => US_ZONES.test(timeZone);

const AMERICAN: Record<string, string> = { en: 'en-US', es: 'es-US' };

/**
 * How dates and times of this salon read: American in English and Spanish ("January 5", "3:30 PM"),
 * every other language keeps its own way, and so do English and Spanish outside the USA.
 */
export function salonTag(tag: string, timeZone: string): string {
  return isUsTimeZone(timeZone) ? (AMERICAN[tag.slice(0, 2)] ?? tag) : tag;
}

/**
 * "3:30 PM" in the USA, "15:30" everywhere else: Greek and Albanian would otherwise get a 12-hour
 * clock in letters while the apps show 24 hours.
 */
export function clockParts(tag: string) {
  return tag.endsWith('-US')
    ? ({ hour: 'numeric', minute: '2-digit' } as const)
    : ({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const);
}

/** Intl puts a narrow space before PM, which some mail programs and phones show as a box. */
export const plainSpaces = (text: string): string => text.replace(/\u202f/g, ' ');

/** "15:30" in the salon's time zone → "3:30 PM" for a US salon read in English or Spanish. */
export function clockText(time: string, tag: string, timeZone: string): string {
  const american = salonTag(tag, timeZone);
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || !american.endsWith('-US')) return time;
  return plainSpaces(
    new Intl.DateTimeFormat(american, { ...clockParts(american), timeZone: 'UTC' }).format(
      Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])),
    ),
  );
}

/** "2027-01-05" → "05.01", or "01/05" for a US salon read in English or Spanish. */
export function shortDate(date: string, tag: string, timeZone: string): string {
  const [day, month] = [date.slice(8, 10), date.slice(5, 7)];
  return salonTag(tag, timeZone).endsWith('-US') ? `${month}/${day}` : `${day}.${month}`;
}

/** "ul. Długa 1, 00-001 Warszawa"; "123 Main St, Austin, TX 78701". */
export function addressText(a: {
  addressLine: string;
  postalCode: string;
  city: string;
  state?: string | null;
}): string {
  return a.state
    ? `${a.addressLine}, ${a.city}, ${a.state} ${a.postalCode}`
    : `${a.addressLine}, ${a.postalCode} ${a.city}`;
}

/** Some entries of a set of words: a renamed or removed key does not compile. */
export type WordChanges<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]?: WordChanges<T[K]> }
      : string;

/** The words that differ in American English and American Spanish; all others stay. */
export interface AmericanWords<T> {
  en?: WordChanges<T>;
  es?: WordChanges<T>;
}

function change<T>(words: T, changes: WordChanges<T>): T {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes))
    return changes as T;
  const result = { ...words };
  for (const key of Object.keys(changes) as (keyof T)[])
    result[key] = change(words[key], (changes as Record<keyof T, never>)[key]);
  return result;
}

/**
 * The words of a letter, a push or an SMS in the reader's language. For a salon in the USA the
 * American entries replace the British and Castilian ones ("canceled", "tarjeta de regalo");
 * these are variants of `en` and `es`, not languages of their own.
 */
export function salonWords<T>(
  words: Record<Locale, T>,
  locale: Locale,
  timeZone: string | undefined,
  american: AmericanWords<T>,
): T {
  const changes =
    timeZone && isUsTimeZone(timeZone) && (locale === 'en' || locale === 'es')
      ? american[locale]
      : undefined;
  return changes ? change(words[locale], changes) : words[locale];
}
