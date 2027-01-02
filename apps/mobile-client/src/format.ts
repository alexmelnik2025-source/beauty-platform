import type { ClientAppointment, ClientVisitSummary, Locale, Slot } from './api';
import { fill } from './i18n';
import { clockText, isUsTimeZone, usAddress, usTag, type SalonAddress } from './us';

/** Dates and prices as the client reads them. No React Native here — tested in Vitest. */

export const LOCALE_TAGS: Record<Locale, string> = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  tr: 'tr-TR',
  sq: 'sq-AL',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
};

/**
 * The tag for a salon's dates, times and numbers: LOCALE_TAGS, except en-US and es-US in the USA.
 * Without a time zone (no salon at all) the phone's own decides.
 */
export function salonTag(locale: Locale, timeZone?: string | null): string {
  return usTag(locale, timeZone) ?? LOCALE_TAGS[locale];
}

/** A salon-local YYYY-MM-DD. Reject impossible days before Date can roll them forward. */
function calendarDay(value: string): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

/** ISO instant from the API. A wall-clock time alone is ambiguous on the client's device. */
export function parseInstant(iso: string): number {
  const match =
    typeof iso === 'string' && /^(\d{4}-\d{2}-\d{2})T.+(?:Z|[+-]\d{2}:?\d{2})$/i.exec(iso);
  return match && calendarDay(match[1]!) ? Date.parse(iso) : NaN;
}

/**
 * "wtorek, 10 listopada" for the salon-local date YYYY-MM-DD (no time zone shift). The salon's
 * time zone only says whether it is an American one: "Tuesday, November 10".
 */
export function formatDay(date: string, locale: Locale, timeZone?: string | null): string {
  const day = calendarDay(date);
  if (!day) return '—';
  return new Intl.DateTimeFormat(salonTag(locale, timeZone), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(day);
}

/** Intl has no short Lithuanian or Bulgarian months: it answers "12" for December. */
const SHORT_MONTHS: Partial<Record<Locale, string[]>> = {
  lt: 'saus. vas. kov. bal. geg. birž. liep. rugpj. rugs. spal. lapkr. gruod.'.split(' '),
  bg: 'яну фев март апр май юни юли авг септ окт ноем дек'.split(' '),
};

/** The month under the day on a visit's card: "gru", "Dez", "gruod". */
export function shortMonth(date: Date, locale: Locale, timeZone?: string | null): string {
  const month =
    SHORT_MONTHS[locale]?.[date.getUTCMonth()] ??
    new Intl.DateTimeFormat(salonTag(locale, timeZone), { month: 'short', timeZone: 'UTC' }).format(
      date,
    );
  return month.replace(/\.$/, '');
}

/** "вт, 5 янв" on a button with a time: the weekday and the day of a salon-local date. */
export function shortDay(date: string, locale: Locale, timeZone?: string | null): string {
  const day = calendarDay(date);
  if (!day) return '—';
  if (SHORT_MONTHS[locale])
    return `${dayChip(date, locale).weekday}, ${day.getUTCDate()} ${shortMonth(day, locale)}`;
  return new Intl.DateTimeFormat(salonTag(locale, timeZone), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(day)
    .replace(/\.$/, '');
}

/** Salon currencies Intl rounds to whole units, though their prices are kept in hundredths. */
const ROUNDED_BY_INTL = new Set(['HUF', 'ALL']);

/** Dollars read "$20" in English and Spanish, never "US$20" (launch in the USA, 01.01.2027). */
const DOLLAR_TAGS: Partial<Record<Locale, string>> = { en: 'en-US', es: 'es-US' };
export const dollarTag = (currency: string, locale: Locale) =>
  currency.toUpperCase() === 'USD' ? DOLLAR_TAGS[locale] : undefined;

/** Prices come in hundredths of the salon's currency (ISO 4217, launch task L5). */
export function formatPrice(
  hundredths: number,
  currency: string,
  locale: Locale,
  currencyDisplay: 'symbol' | 'code' = 'symbol',
): string {
  if (
    !Number.isFinite(hundredths) ||
    Math.abs(hundredths) > Number.MAX_SAFE_INTEGER ||
    typeof currency !== 'string' ||
    !/^[a-z]{3}$/i.test(currency)
  )
    return '—';
  const zloty = currency.toUpperCase() === 'PLN';
  const dollars = dollarTag(currency, locale);
  const formatter = new Intl.NumberFormat(
    zloty ? LOCALE_TAGS.pl : (dollars ?? LOCALE_TAGS[locale]),
    {
      style: 'currency',
      currency,
      currencyDisplay: zloty || dollars ? 'symbol' : currencyDisplay,
      ...((zloty || dollars) && hundredths % 100 === 0 && { minimumFractionDigits: 0 }),
      ...(ROUNDED_BY_INTL.has(currency.toUpperCase()) && {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    },
  );
  if (!Number.isSafeInteger(hundredths) || Math.abs(hundredths) <= 2 ** 32)
    return formatter.format(hundredths === 0 ? 0 : hundredths / 100);

  // Format whole units and the subunit separately: a large double cannot hold both exactly.
  const cents = hundredths % 100;
  const whole = (hundredths - cents) / 100;
  if (!cents) return formatter.format(whole);
  const digits = formatter.resolvedOptions().maximumFractionDigits;
  if (!digits)
    return formatter.format(whole + Math.sign(cents) * Math.round(Math.abs(cents) / 100));
  // The supported locales use Latin digits. Replace only the trailing fractional zeros.
  const fraction = String(Math.abs(cents)).padStart(2, '0').padEnd(digits, '0');
  return formatter.format(whole).replace(/0+(?=\D*$)/, fraction);
}

/** "20%", "20 %" or "%20", as the language writes it. */
export function formatPercent(percent: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], { style: 'percent' }).format(percent / 100);
}

/**
 * Service lists always show the starting price, even for a single price.
 */
export function servicePriceText(
  service: { priceFromGrosze: number; priceToGrosze: number },
  currency: string,
  locale: Locale,
  fromText: string,
): string {
  const varies = service.priceFromGrosze < service.priceToGrosze;
  const from = formatPrice(service.priceFromGrosze, currency, locale, varies ? 'code' : 'symbol');
  return fromText.replace('{price}', from);
}

/**
 * "ul. Marszałkowska 1, Warszawa" — the parts the salon filled in; in the USA always
 * "123 Main St, Austin, TX 78701".
 */
export function salonAddress(salon: SalonAddress | null | undefined): string {
  return (
    (salon && usAddress(salon)) ||
    [salon?.addressLine, salon?.city]
      .map((part) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean)
      .join(', ')
  );
}

/**
 * Visits grouped by day, in the order the API sent them (upcoming: soonest first,
 * history: newest first), so the list reads like a calendar.
 */
export function groupByDay(
  items: ClientAppointment[],
): { date: string; items: ClientAppointment[] }[] {
  const groups: { date: string; items: ClientAppointment[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.date === item.date) last.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }
  return groups;
}

/**
 * A missing instant or an unknown salon time zone has no reliable display value. At a US salon
 * (`salonZone`, by default the zone of `options`) the clock has 12 hours in English and Spanish,
 * also when `options` ask for 24.
 */
export function formatInstant(
  iso: string,
  locale: Locale,
  options: Intl.DateTimeFormatOptions,
  salonZone: string | null | undefined = options.timeZone,
): string {
  try {
    const american = usTag(locale, salonZone);
    if (!american)
      return new Intl.DateTimeFormat(LOCALE_TAGS[locale], options).format(parseInstant(iso));
    const { hourCycle: _24, ...rest } = options;
    return (
      new Intl.DateTimeFormat(american, { ...rest, ...(rest.hour && { hour: 'numeric' }) })
        .format(parseInstant(iso))
        // Phones differ in the space before PM (a narrow one in some).
        .replace(/\u202f/g, ' ')
    );
  } catch (error) {
    if (error instanceof RangeError) return '—';
    throw error;
  }
}

/** "10 listopada 15:30" — a moment (ISO) shown in the salon's time zone, not the phone's. */
export function formatMoment(iso: string, timeZone: string, locale: Locale): string {
  if (!timeZone) return '—';
  return formatInstant(iso, locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "10 lutego 2027" — the date of a moment (ISO) in the salon's time zone. */
export function formatDate(iso: string, timeZone: string | undefined, locale: Locale): string {
  return formatInstant(iso, locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** "wt" + "10" for the day strip of "Change time" (salon-local date, no time zone shift). */
export function dayChip(date: string, locale: Locale): { weekday: string; day: string } {
  const local = calendarDay(date);
  if (!local) return { weekday: '', day: '—' };
  const weekday = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(local);
  return { weekday, day: String(local.getUTCDate()) };
}

function bookableSlots(slots: Slot[]): Slot[] {
  if (!Array.isArray(slots)) return [];
  return slots.filter((slot) => {
    return (
      slot &&
      calendarDay(slot.date) &&
      typeof slot.time === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time) &&
      Number.isFinite(parseInstant(slot.start)) &&
      Array.isArray(slot.staffIds) &&
      slot.staffIds.length > 0 &&
      slot.staffIds.every((id) => typeof id === 'string' && id.trim().length > 0)
    );
  });
}

/**
 * Free times grouped by the salon's local day, in order; the visit's own time is left out
 * (moving to the same time changes nothing).
 */
export function slotsByDay(
  slots: Slot[],
  current?: { start: string },
): { date: string; slots: Slot[] }[] {
  const days: { date: string; slots: Slot[] }[] = [];
  const currentStart = current ? parseInstant(current.start) : NaN;
  for (const slot of bookableSlots(slots)) {
    if (current && Date.parse(slot.start) === currentStart) continue;
    const last = days.at(-1);
    if (last && last.date === slot.date) last.slots.push(slot);
    else days.push({ date: slot.date, slots: [slot] });
  }
  return days;
}

/** Key of "any specialist" in `nearestByStaff`. */
export const ANY_STAFF = '';

/**
 * Task 12: the first free time of each specialist (and of anyone, under ANY_STAFF) from the
 * free times of a service for every specialist (each slot lists who is free).
 */
export function nearestByStaff(slots: Slot[]): Map<string, Slot> {
  const first = new Map<string, Slot>();
  const sorted = bookableSlots(slots).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  for (const slot of sorted) {
    if (!first.has(ANY_STAFF)) first.set(ANY_STAFF, slot);
    for (const id of slot.staffIds) if (!first.has(id)) first.set(id, slot);
  }
  return first;
}

/**
 * "Dziś wolne od 14:30" / "Jutro wolne od 09:00" / "Najbliższy wolny termin: pt., 6 lis, 12:00";
 * `today` and `tomorrow` are the salon's local dates.
 */
export function nearestText(
  slot: Slot | undefined,
  days: { today: string; tomorrow: string },
  texts: { nearestToday: string; nearestTomorrow: string; nearestOn: string; nearestNone: string },
  locale: Locale,
  timeZone?: string | null,
): string {
  if (!slot) return texts.nearestNone;
  const time = clockText(slot.time, locale, timeZone);
  if (slot.date === days.today) return fill(texts.nearestToday, { time });
  if (slot.date === days.tomorrow) return fill(texts.nearestTomorrow, { time });
  const local = calendarDay(slot.date);
  if (!local) return texts.nearestNone;
  const day = new Intl.DateTimeFormat(salonTag(locale, timeZone), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(local);
  return fill(texts.nearestOn, { day, time });
}

/** What the client can do with a visit on its card. */
export function visitActions(visit: Pick<ClientAppointment, 'status' | 'canChange' | 'end'>): {
  cancel: boolean;
  /** Change the time (same rules as cancelling: confirmed and before the salon's deadline). */
  move: boolean;
  /** Still ahead and confirmed, but past the salon's deadline — call the salon instead. */
  tooLate: boolean;
} {
  const confirmed = visit.status === 'confirmed';
  return {
    cancel: confirmed && visit.canChange,
    move: confirmed && visit.canChange,
    tooLate: confirmed && !visit.canChange && parseInstant(visit.end) > Date.now(),
  };
}

/** Task 180b: "1,2" — kilometres from the client, one decimal, as the language writes numbers. */
export function formatKm(km: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    minimumFractionDigits: km < 10 ? 1 : 0,
    maximumFractionDigits: km < 10 ? 1 : 0,
  }).format(km);
}

/** The short name of a mile where "mi" would be unreadable. */
const MILES: Partial<Record<Locale, (whole: boolean) => string>> = {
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
  locale: Locale,
  timeZone: string | null | undefined,
): string {
  if (!isUsTimeZone(timeZone)) return fill(text, { km: formatKm(km, locale) });
  const miles = km * 0.621371;
  const unit = MILES[locale]?.(miles >= 10) ?? 'mi';
  return fill(text.replace(/\{km\}\s*(km|км|χλμ\.)/, `{km} ${unit}`), {
    km: formatKm(miles, locale),
  });
}

/**
 * Task 180b: the stars on a salon's card — "★ 4,5 · opinie: 2"; null without reviews.
 * `text` is the language's "★ {rating} · …: {n}".
 */
export function ratingText(
  salon: { rating: number | null; reviewCount: number },
  text: string,
  locale: Locale,
): string | null {
  if (
    salon.rating === null ||
    !Number.isFinite(salon.rating) ||
    !Number.isSafeInteger(salon.reviewCount) ||
    salon.reviewCount <= 0
  )
    return null;
  const rating = new Intl.NumberFormat(LOCALE_TAGS[locale], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(salon.rating);
  return fill(text, { rating, n: String(salon.reviewCount) });
}

/**
 * Task 293: "Twoje wizyty" — "Odbyte wizyty: 3 · w salonach: 2 · od 9 lutego 2027" and
 * "Zapłacono łącznie: 180 zł" (several currencies joined with "+"; null when nothing paid).
 * The first visit's date is read in the phone's time zone.
 */
export function visitSummaryLines(
  summary: ClientVisitSummary,
  texts: {
    summaryVisits: string;
    summarySalons: string;
    summarySince: string;
    summarySpent: string;
  },
  locale: Locale,
  timeZone?: string,
): { visits: string; spent: string | null } {
  const parts = [fill(texts.summaryVisits, { n: String(summary.completed) })];
  if (summary.salons > 1) parts.push(fill(texts.summarySalons, { n: String(summary.salons) }));
  if (summary.firstVisitAt) {
    const date = formatDate(summary.firstVisitAt, timeZone, locale);
    if (date !== '—') parts.push(fill(texts.summarySince, { date }));
  }
  // Never present a partial sum as the total across all currencies.
  const spent = Array.isArray(summary.spent)
    ? summary.spent.map((s) => formatPrice(s?.amountGrosze, s?.currency, locale))
    : [];
  return {
    visits: parts.join(' · '),
    spent:
      spent.length && !spent.includes('—')
        ? fill(texts.summarySpent, { amount: spent.join(' + ') })
        : null,
  };
}

/** Task 298: every salon of the visits once, in the order they come (the latest visit first). */
export function salonsOf(items: ClientAppointment[]): { slug: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const a of items) if (!seen.has(a.salon.slug)) seen.set(a.salon.slug, a.salon.name);
  return [...seen].map(([slug, name]) => ({ slug, name }));
}
