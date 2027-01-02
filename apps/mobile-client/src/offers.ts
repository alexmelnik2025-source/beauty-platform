import type { components, paths } from '@beauty/api-client';
import { addDays, type Locale, type Slot, type Specialty, type SpokenLanguage } from './api';
import { distanceText, formatKm, formatPrice, shortDay } from './format';
import { fill } from './i18n';
import type { MapBounds } from './map';
import type { Place } from './location';
import { pluralForm } from './plural';
import type { SearchWords } from './locales/searchWords';
import { clockText, isUsTimeZone } from './us';

/**
 * The search of specialists: what the client asks for, the request made from it and the words on
 * the conditions. One result is one specialist with one of their services. No React Native here —
 * tested in Vitest (test/offers.test.ts).
 */
export type OfferSearch = components['schemas']['OfferSearch'];
export type Offer = OfferSearch['items'][number];
export type OfferTime = Offer['times'][number];
export type Alternative = OfferSearch['alternatives'][number];
export type Suggestions = components['schemas']['SearchSuggestions'];
export type SearchAlert = components['schemas']['SearchAlert'];
export type FavoriteSpecialistItem = components['schemas']['FavoriteSpecialists']['items'][number];
export type Skill = Offer['skills'][number];
export type OfferQuery = NonNullable<
  paths['/v1/public/offers/search']['post']['requestBody']
>['content']['application/json'];
export type OfferSort = NonNullable<OfferQuery['sort']>;

/** What was looked for: words typed, a chosen suggestion or "others of this salon". */
export interface SearchSubject {
  /** What stands in the field and in the history. */
  text: string;
  q?: string;
  skills?: Skill[];
  staffId?: string;
}

export interface Conditions {
  /** YYYY-MM-DD; missing = any day. */
  date?: string;
  fromMinute?: number;
  toMinute?: number;
  maxPrice?: { grosze: number; currency: string };
  radiusKm?: number;
  /** "Search in this area": stands in place of the distance. */
  bounds?: MapBounds;
  sort: OfferSort;
  /** Every fitting specialist of one salon. */
  salon?: { slug: string; name: string };
}

export const NO_CONDITIONS: Conditions = { sort: 'soonest' };

/** How the results are shown. Another view (photos of works) joins the list and its screen. */
export type SearchView = 'list' | 'invib' | 'map';

export const MORNING_END = 12 * 60;
export const EVENING = 17 * 60;
export const DAY_PARTS: readonly { fromMinute?: number; toMinute?: number }[] = [
  {},
  { toMinute: MORNING_END },
  { fromMinute: MORNING_END, toMinute: EVENING },
  { fromMinute: EVENING },
];

export function offerQuery(
  subject: SearchSubject,
  conditions: Conditions,
  shared: {
    languages: SpokenLanguage[];
    specialty: Specialty | null;
    place: Place | null;
    /** Of the salons seen: prices can only be put in order within one currency. */
    currency: string;
  },
  page: { perSalon: 1 | 2; page?: number; pageSize: number },
): OfferQuery {
  const { date, fromMinute, toMinute, maxPrice, bounds, salon } = conditions;
  const { place } = shared;
  const radiusKm = place && !bounds ? conditions.radiusKm : undefined;
  const sort = conditions.sort === 'distance' && !place ? 'soonest' : conditions.sort;
  return {
    ...(subject.q?.trim() && { q: subject.q.trim() }),
    ...(subject.skills?.length && { skills: subject.skills }),
    ...(subject.staffId && { staffId: subject.staffId }),
    ...(shared.specialty && { specialty: shared.specialty }),
    ...(shared.languages.length && { language: shared.languages }),
    ...(date && { date }),
    ...(fromMinute !== undefined && { fromMinute }),
    ...(toMinute !== undefined && { toMinute }),
    ...(maxPrice && { maxPriceGrosze: maxPrice.grosze }),
    ...((maxPrice || sort === 'price') && { currency: maxPrice?.currency ?? shared.currency }),
    ...(place && { near: { latitude: place.latitude, longitude: place.longitude } }),
    ...(radiusKm !== undefined && { radiusKm }),
    ...(bounds && { bounds }),
    ...(salon && { salon: salon.slug }),
    sort,
    ...page,
  };
}

/** Each condition once, as on the button of the filters. */
export function countConditions(
  c: Conditions,
  shared: { languages: SpokenLanguage[]; specialty: Specialty | null },
) {
  return [hasTime(c), c.maxPrice, hasPlace(c), shared.languages.length, shared.specialty].filter(
    Boolean,
  ).length;
}
export const hasTime = (c: Conditions) =>
  Boolean(c.date) || c.fromMinute !== undefined || c.toMinute !== undefined;
export const hasPlace = (c: Conditions) => c.radiusKm !== undefined || c.bounds !== undefined;

/** Puts one changed condition of the server over the search that found nobody. */
export function applyAlternative(
  subject: SearchSubject,
  conditions: Conditions,
  change: Alternative['change'],
  words: SearchWords,
): {
  subject: SearchSubject;
  conditions: Conditions;
  languages?: SpokenLanguage[];
  specialty?: null;
} {
  const next = { ...conditions };
  if (change.date) next.date = change.date;
  for (const key of ['fromMinute', 'toMinute'] as const) {
    const value = change[key];
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  if (change.radiusKm !== undefined) {
    next.radiusKm = change.radiusKm;
    delete next.bounds;
  }
  if (change.maxPriceGrosze !== undefined && next.maxPrice)
    next.maxPrice = { ...next.maxPrice, grosze: change.maxPriceGrosze };
  let changed = subject;
  if (change.q !== undefined || change.skills) {
    const q = change.q === undefined ? subject.q : (change.q ?? undefined);
    const skills = change.skills ?? subject.skills;
    changed = { ...subject, q, skills, text: subjectText(q ?? '', skills, words) };
  }
  return {
    subject: changed,
    conditions: next,
    ...(change.language && { languages: change.language }),
    ...(change.specialty === null && { specialty: null }),
  };
}

const upper = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);
/** Inside a sentence or after a comma. */
export const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

/** "Strzyżenie męskie, włosy kręcone". Skills this version does not know are left out. */
export function subjectText(q: string, skills: readonly string[] | undefined, words: SearchWords) {
  const names = skillNames(skills, words);
  const text = [q.trim(), ...names.map((name) => (q.trim() ? lower(name) : name))];
  return text.filter(Boolean).join(', ');
}

/** The list of skills may grow: an unknown code is not shown. */
export function skillNames(skills: readonly string[] | undefined, words: SearchWords): string[] {
  const names: Partial<Record<string, string>> = words.skills;
  return (skills ?? []).flatMap((code) => (Object.hasOwn(names, code) ? names[code]! : []));
}

/**
 * On a card: the skills that were asked for, otherwise the first two. A server older than the app
 * does not send them yet: the card is shown without them.
 */
export function cardSkills(offer: Partial<Pick<Offer, 'skills'>>, asked?: readonly string[]) {
  const skills = offer.skills ?? [];
  const wanted = skills.filter((skill) => asked?.includes(skill));
  return wanted.length ? wanted : skills.slice(0, 2);
}

const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export interface Reading {
  words: SearchWords;
  locale: Locale;
  /** Of the salons found, or the phone's: it decides between km and miles, 24 and 12 hours. */
  timeZone: string;
  today: string;
}

export function dayText(date: string, { words, locale, timeZone, today }: Reading) {
  if (date === today) return words.today;
  if (date === addDays(today, 1)) return words.tomorrow;
  return shortDay(date, locale, timeZone);
}

export function hoursText(
  { fromMinute: from, toMinute: to }: Pick<Conditions, 'fromMinute' | 'toMinute'>,
  { words, locale, timeZone }: Reading,
) {
  const time = (minute: number) => clockText(clock(minute), locale, timeZone);
  if (from !== undefined && to !== undefined) return `${time(from)}–${time(to)}`;
  if (from !== undefined)
    return fill(from === EVENING ? words.after : words.from, { time: time(from) });
  return to === undefined ? '' : fill(words.until, { time: time(to) });
}

/** "Dziś po 17:00"; nothing when any day and hour will do. */
export function whenText(c: Conditions, reading: Reading): string {
  const hours = hoursText(c, reading);
  if (!c.date) return hours;
  return hours ? `${dayText(c.date, reading)} ${lower(hours)}` : dayText(c.date, reading);
}

export function priceLimitText(
  price: { grosze: number; currency: string },
  { words, locale }: Reading,
) {
  return fill(words.upTo, { value: formatPrice(price.grosze, price.currency, locale) });
}

const KM_IN_MILE = 1.609344;
/** Where the client may look: round numbers of the country's own measure. */
export function radiusChoices(timeZone: string) {
  return isUsTimeZone(timeZone)
    ? [1, 3, 5].map((miles) => Math.round(miles * KM_IN_MILE * 100) / 100)
    : [2, 5, 10];
}

/** "km" as the language writes it. */
const kmUnit = (locale: Locale) =>
  locale === 'el' ? 'χλμ.' : ['ru', 'uk', 'bg'].includes(locale) ? 'км' : 'km';

/** "2,1 km" on a card; miles near a salon in the USA. */
export const shortDistance = (km: number, locale: Locale, timeZone: string) =>
  // The number and its unit stay on one line.
  distanceText(`{km} ${kmUnit(locale)}`, km, locale, timeZone).replace(/ /g, '\u00a0');

export function radiusText(km: number, { words, locale, timeZone }: Reading) {
  const us = isUsTimeZone(timeZone);
  const count = us ? km / KM_IN_MILE : km;
  const whole = Math.abs(count - Math.round(count)) < 0.05;
  const value = `${whole ? Math.round(count) : formatKm(count, locale)} ${
    us ? 'mi' : kmUnit(locale)
  }`;
  return fill(words.upTo, { value });
}

/** Round prices of a service in the salon's own currency, in whole units. */
const PRICES: Record<string, readonly number[]> = {
  PLN: [100, 150, 200],
  EUR: [25, 40, 60],
  USD: [30, 50, 80],
  GBP: [25, 40, 60],
  CHF: [40, 70, 100],
  CZK: [400, 700, 1000],
  HUF: [5000, 10000, 15000],
  RON: [80, 120, 200],
  SEK: [300, 500, 800],
  DKK: [200, 350, 500],
  NOK: [400, 600, 900],
  ALL: [1000, 2000, 3000],
  TRY: [500, 1000, 1500],
  MKD: [500, 1000, 1500],
  RSD: [1000, 2000, 3000],
  BAM: [20, 40, 60],
  MDL: [200, 400, 600],
  UAH: [400, 700, 1000],
  GEL: [30, 60, 100],
  AMD: [5000, 10000, 15000],
  AZN: [20, 40, 60],
  KZT: [5000, 10000, 15000],
  KGS: [500, 1000, 1500],
  UZS: [100000, 200000, 300000],
  TJS: [50, 100, 150],
  TMT: [50, 100, 150],
  BYN: [30, 60, 100],
  RUB: [1000, 2000, 3000],
};
export const priceChoices = (currency: string) =>
  (PRICES[currency.toUpperCase()] ?? [50, 100, 200]).map((units) => units * 100);

/** The server may propose a limit that is not among the buttons: it gets one of its own. */
export function withCurrent(choices: readonly number[], current: number | undefined) {
  if (current === undefined || choices.includes(current)) return [...choices];
  return [...choices, current].sort((a, b) => a - b);
}

/** "Jutro po 17:00", "Do 8 km", "Do 220 zł": what to change and to what. */
export function alternativeText(
  alternative: Alternative,
  conditions: Conditions,
  subject: SearchSubject,
  reading: Reading,
  names: {
    language: string;
    anyLanguage: string;
    kind: string;
    anyKind: string;
    spoken: Record<SpokenLanguage, string>;
  },
): string {
  const { change, condition } = alternative;
  const { words } = reading;
  switch (condition) {
    case 'date':
    case 'time': {
      const next = applyAlternative(subject, conditions, change, words).conditions;
      return upper(whenText(next, reading) || words.anyDay);
    }
    case 'radius':
      return change.radiusKm === undefined
        ? `${words.distance}: ${lower(words.any)}`
        : upper(radiusText(change.radiusKm, reading));
    case 'price':
      return change.maxPriceGrosze === undefined || !conditions.maxPrice
        ? `${words.price}: ${lower(words.any)}`
        : upper(priceLimitText({ ...conditions.maxPrice, grosze: change.maxPriceGrosze }, reading));
    case 'language':
      return change.language?.length
        ? `${names.language}: ${change.language.map((code) => names.spoken[code]).join(', ')}`
        : names.anyLanguage;
    case 'specialty':
      return `${names.kind}: ${lower(names.anyKind)}`;
    case 'skills':
      return fill(words.without, {
        skill: skillNames(
          (subject.skills ?? []).filter((skill) => !change.skills?.includes(skill)),
          words,
        ).join(', '),
      });
  }
}

/** "2 specjalistów", and "ponad 2" when not everyone could be looked at. */
export function peopleText(count: number, complete: boolean, locale: Locale, words: SearchWords) {
  const form = pluralForm(locale, count);
  const text = form === 'one' ? words.one : form === 'few' ? words.few : words.many;
  return fill(text, { n: `${count}${complete ? '' : '+'}` });
}

export function foundText(answer: Pick<OfferSearch, 'total' | 'totalIsComplete'>, w: SearchWords) {
  return fill(answer.totalIsComplete ? w.found : w.foundOver, { n: String(answer.total) });
}

/** On a button with a time: today and the day that was asked for need no name. */
export function timeLabel(time: OfferTime, asked: string | undefined, reading: Reading): string {
  const hour = clockText(time.time, reading.locale, reading.timeZone);
  if (time.date === asked || time.date === reading.today) return hour;
  return `${dayText(time.date, reading)} ${hour}`;
}

/** The chosen time as the booking takes it. */
export const offerSlot = (offer: Pick<Offer, 'staffId'>, time: OfferTime): Slot => ({
  start: time.start,
  date: time.date,
  time: time.time,
  staffIds: [offer.staffId],
  discountPercent: time.discountPercent,
});

export const offerKey = (offer: Offer) => `${offer.staffId}/${offer.service.id}`;

/** The next page never repeats a card that moved between two reads. */
export function mergeOffers(before: Offer[], incoming: Offer[]): Offer[] {
  const all = new Map(before.map((offer) => [offerKey(offer), offer]));
  for (const offer of incoming) all.set(offerKey(offer), offer);
  return [...all.values()];
}

/** An incomplete answer must not look like an empty one. */
export function validateOffers(data: OfferSearch): OfferSearch {
  if (
    !Array.isArray(data?.items) ||
    data.items.some(
      (o) => !o?.staffId || !o.salon?.slug || !o.service?.id || !Array.isArray(o.times),
    ) ||
    !Number.isInteger(data.total) ||
    !Number.isInteger(data.page) ||
    !Number.isInteger(data.pageCount)
  )
    throw new TypeError('Incomplete search of specialists');
  return data;
}

/** The search an alert was set for, opened from its notification. */
export function searchOfAlert(alert: SearchAlert, words: SearchWords) {
  const { specialist, salon } = alert;
  const text = specialist?.name ?? subjectText(alert.q ?? '', alert.skills, words);
  const conditions: Conditions = {
    ...NO_CONDITIONS,
    date: alert.date,
    ...(salon && { salon }),
    ...(alert.fromMinute !== null && { fromMinute: alert.fromMinute }),
    ...(alert.toMinute !== null && { toMinute: alert.toMinute }),
    ...(alert.maxPriceGrosze !== null &&
      alert.currency && { maxPrice: { grosze: alert.maxPriceGrosze, currency: alert.currency } }),
  };
  const subject: SearchSubject = {
    text,
    ...(alert.q && { q: alert.q }),
    ...(alert.skills.length && { skills: alert.skills }),
    ...(specialist && { staffId: specialist.id }),
  };
  return { subject, conditions, languages: alert.language, specialty: alert.specialty };
}

/** The body of "tell me when a time becomes free": the same search without the order of results. */
export function alertQuery(query: OfferQuery) {
  const { sort: _s, perSalon: _p, page: _n, pageSize: _z, date, currency, ...rest } = query;
  if (!date) return null;
  return { ...rest, date, ...(rest.maxPriceGrosze !== undefined && { currency }) };
}

/**
 * The alert already set for this very search. The server does not keep the place of an alert, so a
 * search with one is never taken for an older alert.
 */
export function sameAlert(alert: SearchAlert, query: OfferQuery): boolean {
  if (query.bounds || query.radiusKm !== undefined) return false;
  const list = (codes: readonly string[] | undefined) => [...(codes ?? [])].sort().join();
  return (
    alert.status === 'waiting' &&
    (alert.q ?? '') === (query.q ?? '') &&
    alert.specialist?.id === query.staffId &&
    alert.salon?.slug === query.salon?.toLowerCase() &&
    alert.date === query.date &&
    (alert.fromMinute ?? undefined) === query.fromMinute &&
    (alert.toMinute ?? undefined) === query.toMinute &&
    (alert.maxPriceGrosze ?? undefined) === query.maxPriceGrosze &&
    (alert.specialty ?? undefined) === query.specialty &&
    list(alert.skills) === list(query.skills) &&
    list(alert.language) === list(query.language)
  );
}
