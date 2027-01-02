/**
 * Time-zone arithmetic with the built-in Intl API (the same rules as the API's
 * scheduling/time.ts). Local date = 'YYYY-MM-DD' in the salon's time zone.
 */
import type { Currency } from '@beauty/api-client';
import { isTwelveHour } from './us';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function parts(instant: number, timeZone: string) {
  const p: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour! % 24, mi: p.minute! };
}

function offsetMinutes(instant: number, timeZone: string): number {
  const p = parts(instant, timeZone);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
  return Math.round((asUtc - Math.floor(instant / MINUTE_MS) * MINUTE_MS) / MINUTE_MS);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function toLocal(instant: number | string, timeZone: string) {
  const ms = typeof instant === 'string' ? Date.parse(instant) : instant;
  const p = parts(ms, timeZone);
  return {
    date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`,
    minute: p.h * 60 + p.mi,
    time: `${pad(p.h)}:${pad(p.mi)}`,
  };
}

export function todayIn(timeZone: string): string {
  return toLocal(Date.now(), timeZone).date;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The instant of a local wall-clock time (earlier one when it occurs twice). */
export function zonedToInstant(date: string, minute: number, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d) + minute * MINUTE_MS;
  const before = offsetMinutes(wall - DAY_MS, timeZone);
  const after = offsetMinutes(wall + DAY_MS, timeZone);
  const candidates = [...new Set([before, after])]
    .map((offset) => wall - offset * MINUTE_MS)
    .filter((instant) => wall - offsetMinutes(instant, timeZone) * MINUTE_MS === instant)
    .sort((a, b) => a - b);
  return candidates[0] ?? wall - before * MINUTE_MS;
}

export function clockToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

export function minutesToClock(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/**
 * "15:30" — a moment (ISO) in this time zone; "3:30 PM" with the tag of a US salon (lib/us.ts
 * `salonTag`). Pass more options for a date with the time.
 */
export function formatMoment(
  iso: string,
  timeZone: string,
  localeTag: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return (
    new Intl.DateTimeFormat(localeTag, {
      ...options,
      timeZone,
      hour: isTwelveHour(localeTag) ? 'numeric' : '2-digit',
      minute: '2-digit',
    })
      .format(new Date(iso))
      // Browsers differ in the space before PM (a narrow one in some).
      .replace(/\u202f/g, ' ')
  );
}

/** "piątek, 23 października" in the reader's language. */
export function formatDay(date: string, localeTag: string, opts?: { short?: boolean }): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: 'UTC',
    weekday: opts?.short ? 'short' : 'long',
    day: 'numeric',
    month: opts?.short ? 'short' : 'long',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Task Q6: "22 lis" — a day with a short month, for one-line headers on a phone. */
export function shortDate(date: string, localeTag: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Task Q6: "16–22 lis" — a week with one short month, for one-line headers on a phone. */
export function shortRange(from: string, to: string, localeTag: string): string {
  const day = (date: string) => {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d));
  };
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).formatRange(day(from), day(to));
}

export function weekdayShort(date: string, localeTag: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(localeTag, { timeZone: 'UTC', weekday: 'short' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/**
 * Currencies a salon can choose (the API accepts exactly these; the type checks the list stays
 * inside what it accepts). Poland first, then the EU, then the rest of Europe and the CIS.
 */
export const CURRENCIES = [
  'PLN',
  'EUR',
  'CZK',
  'HUF',
  'RON',
  'SEK',
  'DKK',
  'NOK',
  'CHF',
  'GBP',
  'ALL',
  'TRY',
  'MKD',
  'RSD',
  'BAM',
  'MDL',
  'UAH',
  'GEL',
  'AMD',
  'AZN',
  'KZT',
  'KGS',
  'UZS',
  'TJS',
  'TMT',
  'BYN',
  'RUB',
  'USD',
] as const satisfies readonly Currency[];

/** "PLN — złoty polski" in the reader's language. */
export function currencyName(currency: string, localeTag: string): string {
  const name = new Intl.DisplayNames([localeTag], { type: 'currency' }).of(currency);
  return name && name !== currency ? `${currency} — ${name}` : currency;
}

/**
 * Owner 26.12: money in Polish zloty reads "zł" in every interface language, never "PLN" —
 * "1 234,50 zł". Zloty is formatted the Polish way; other currencies the reader's own way, but
 * dollars read "$20" in English and Spanish, never "US$20" (launch in the USA, 01.01.2027).
 */
export function moneyTag(currency: string, localeTag: string): string {
  const code = currency.toUpperCase();
  if (code === 'PLN') return 'pl-PL';
  if (code === 'USD' && localeTag === 'en-GB') return 'en-US';
  if (code === 'USD' && localeTag === 'es-ES') return 'es-US';
  return localeTag;
}

/** The currency next to a field label: "zł" for zloty, otherwise the ISO code as before. */
export function currencyLabel(currency: string): string {
  return currency.toUpperCase() === 'PLN' ? 'zł' : currency;
}

/** "zł", "€", "₺": the short sign of a currency, for form labels. */
export function currencySymbol(currency: string, localeTag: string): string {
  return (
    new Intl.NumberFormat(moneyTag(currency, localeTag), { style: 'currency', currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? currency
  );
}

/**
 * "45,00 zł", "€45.00": prices come in hundredths of the salon's currency (ISO 4217, launch
 * task L5), written the way the reader's language does — zloty always the Polish way.
 */
export function formatPrice(hundredths: number, currency: string, localeTag: string): string {
  return new Intl.NumberFormat(moneyTag(currency, localeTag), {
    style: 'currency',
    currency,
    // Intl rounds HUF and ALL to whole units, but salon prices are always in hundredths.
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(hundredths / 100);
}

/**
 * Phone check 08.12: a service's price on the salon page and in the booking — "120 zł",
 * "od 120 zł", "99,50 zł": the currency's sign, no ",00" on a whole amount.
 */
export function formatServicePrice(
  hundredths: number,
  currency: string,
  localeTag: string,
): string {
  const whole = hundredths % 100 === 0;
  return new Intl.NumberFormat(moneyTag(currency, localeTag), {
    style: 'currency',
    currency,
    // Two decimals for every currency: Intl would round HUF and ALL to whole units.
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(hundredths / 100);
}

/** A missing spring hour is normalized by zonedToInstant for day arithmetic.
 * Forms must reject it instead of saving a different wall time. */
export function isLocalTime(instant: number, date: string, minute: number, zone: string): boolean {
  if (!Number.isFinite(instant)) return false;
  const local = toLocal(instant, zone);
  return local.date === date && local.minute === minute;
}
