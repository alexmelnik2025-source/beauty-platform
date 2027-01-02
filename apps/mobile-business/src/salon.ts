import { usState } from './american';
import { countsCash, settlementMode, type SettlementMode } from './settleWindow';
import { ApiError, type Location } from './api';
import { normalizePostalCode } from './newSalon';
import { dialForTimeZone, normalizePhone } from './phone';
import { sameSelection, SPOKEN, type SpokenLanguage } from './profile';
import { OFFERED_DRINKS, type OfferedDrink } from './wishes';

/**
 * "Salon" in the business app (task 131): the owner or a manager changes the salon's name,
 * address, phone, description and switches online booking on or off; task 319 adds the booking
 * rules (how early and how far ahead clients book, until when they change a visit, the step of
 * the times offered), task 320 the questions on the last booking step (mood, drink, a note),
 * task 321 the salon's place on the catalogue map, task 322 the languages spoken at the salon,
 * task 323 the country (time zone) and the currency of the prices, task 324 the booking terms and
 * the privacy policy (without them online booking cannot be switched on).
 * No React Native here — tested in Vitest (test/salon.test.ts). The server checks the right again (owner, or the
 * salon's manager) and refuses online booking without terms and a privacy policy.
 */

export interface DrinkDraft {
  key: string;
  id?: string;
  name: string;
  photoUrl: string | null;
  photo?: { uri: string; mimeType?: string | null } | null;
}

export interface SalonForm {
  name: string;
  addressLine: string;
  city: string;
  /** Two letters in the USA, otherwise empty. */
  state: string;
  postalCode: string;
  phone: string;
  description: string;
  settlementMode: SettlementMode;
  countCash: boolean;
  onlineBookingEnabled: boolean;
  /** Task 319, "Zasady rezerwacji" — typed by the person, checked on save. */
  minLeadMinutes: string;
  bookingHorizonDays: string;
  clientCancelDeadlineMinutes: string;
  slotStepMinutes: number;
  /** "Podpowiadanie godzin": times that leave no gap first; off = every time alike. */
  handyTimesFirst: boolean;
  /** Task 320, "Pytania przy rezerwacji" — the questions on the last booking step. */
  askMood: boolean;
  askDrink: boolean;
  drinks: OfferedDrink[];
  drinkMenu: DrinkDraft[];
  askNote: boolean;
  /** Task 321, "Miejsce na mapie katalogu": "52.23251, 20.95634" as Google Maps gives it. */
  coordinates: string;
  /** Task 322, "Języki w salonie": shown on the booking page. */
  languages: SpokenLanguage[];
  /** Task 323: "Kraj i strefa czasowa" and "Waluta cen", chosen from the lists in country.ts. */
  country: string;
  timezone: string;
  currency: string;
  /** Task 324: "Regulamin i prywatność" — Markdown, as on the salon's pages. */
  bookingTerms: string;
  privacyPolicy: string;
}

/** Task 324: the two texts every salon needs before it takes bookings online. */
export const LEGAL_KEYS = ['bookingTerms', 'privacyPolicy'] as const;
export type LegalKey = (typeof LEGAL_KEYS)[number];
/** The most the server keeps of one text. */
const LEGAL_MAX = 50_000;

/** Task 324: placeholders like {KRS} the salon still has to replace, each once, in order. */
export function placeholders(...texts: string[]): string[] {
  return [...new Set(texts.join('\n').match(/\{[A-Z_]+\}/g) ?? [])];
}

/** Task 319: the steps the booking page offers times in — the server allows only these. */
export const SLOT_STEPS = [5, 10, 15, 30] as const;
/** A week in minutes: the most the server allows for the lead time and the change deadline. */
const WEEK_MINUTES = 7 * 24 * 60;

function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function ruleValue(value: number): string {
  return Number.isInteger(value) ? String(value) : '';
}

function menuDraft(rows: Location['drinkMenu']): DrinkDraft[] {
  if (!Array.isArray(rows)) return [];
  const menu: DrinkDraft[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!textValue(row?.id).trim() || !textValue(row.name).trim() || seen.has(row.id)) continue;
    seen.add(row.id);
    menu.push({
      key: row.id,
      id: row.id,
      name: row.name,
      photoUrl: typeof row.photoUrl === 'string' ? row.photoUrl : null,
    });
  }
  return menu;
}

/** What the form starts with: the salon as the server has it. */
export function salonForm(location: Location): SalonForm {
  return {
    name: textValue(location.name),
    addressLine: textValue(location.addressLine),
    city: textValue(location.city),
    state: textValue(location.state),
    postalCode: textValue(location.postalCode),
    phone: textValue(location.phone),
    description: textValue(location.description),
    settlementMode: settlementMode(location),
    countCash: countsCash(location),
    onlineBookingEnabled: location.onlineBookingEnabled === true,
    minLeadMinutes: ruleValue(location.minLeadMinutes),
    bookingHorizonDays: ruleValue(location.bookingHorizonDays),
    clientCancelDeadlineMinutes: ruleValue(location.clientCancelDeadlineMinutes),
    slotStepMinutes: location.slotStepMinutes,
    handyTimesFirst: location.handyTimesFirst === true,
    askMood: location.askMood === true,
    askDrink: location.askDrink === true,
    drinkMenu: menuDraft(location.drinkMenu),
    drinks: Array.isArray(location.drinks)
      ? [...new Set(location.drinks.filter((d) => OFFERED_DRINKS.includes(d)))]
      : [],
    askNote: location.askNote === true,
    coordinates: formatCoordinates(location.latitude, location.longitude),
    languages: Array.isArray(location.languages)
      ? [...new Set(location.languages.filter((l) => SPOKEN.some(({ code }) => code === l)))]
      : [],
    country: textValue(location.country),
    timezone: textValue(location.timezone),
    currency: textValue(location.currency),
    bookingTerms: textValue(location.bookingTerms),
    privacyPolicy: textValue(location.privacyPolicy),
  };
}

export type SalonProblem =
  | 'name'
  | 'address'
  | 'city'
  | 'state'
  | 'postalCode'
  | 'phone'
  | 'lead'
  | 'horizon'
  | 'deadline'
  | 'coordinates'
  | 'legalTooLong';

export interface SalonChanges {
  name?: string;
  addressLine?: string;
  city?: string;
  state?: string | null;
  postalCode?: string;
  phone?: string | null;
  description?: string;
  settlementMode?: SettlementMode;
  countCash?: boolean;
  onlineBookingEnabled?: boolean;
  minLeadMinutes?: number;
  bookingHorizonDays?: number;
  clientCancelDeadlineMinutes?: number;
  slotStepMinutes?: number;
  handyTimesFirst?: boolean;
  askMood?: boolean;
  askDrink?: boolean;
  drinks?: OfferedDrink[];
  drinkMenu?: { id?: string; name: string }[];
  askNote?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  languages?: SpokenLanguage[];
  country?: string;
  timezone?: string;
  currency?: string;
  bookingTerms?: string;
  privacyPolicy?: string;
}

/** Task 321: the salon's place as one line of text; empty when it has none. */
export function formatCoordinates(latitude: number | null, longitude: number | null): string {
  return typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
    ? `${latitude}, ${longitude}`
    : '';
}

/** Task 321: null = empty (not on the map); 'invalid' = not two numbers in range. */
export function parseCoordinates(
  text: string,
): { latitude: number; longitude: number } | null | 'invalid' {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) return 'invalid';
  const [latitude, longitude] = parts.map(Number) as [number, number];
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 'invalid';
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return 'invalid';
  return { latitude, longitude };
}

/** Task 320: a drink ticked or unticked; the list keeps the order the salon sees it in. */
export function toggleDrink(drinks: OfferedDrink[], drink: OfferedDrink): OfferedDrink[] {
  return drinks.includes(drink)
    ? drinks.filter((d) => d !== drink)
    : OFFERED_DRINKS.filter((d) => d === drink || drinks.includes(d));
}

/** A whole number typed by the person within [min, max], or null. */
function whole(typed: string, min: number, max: number): number | null {
  const text = typed.trim();
  if (!/^\d{1,6}$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

/**
 * Only what changed, checked as the server checks it. A phone typed without a country code
 * gets the salon's (by its time zone); an empty phone removes it, an empty description too.
 */
export function salonChanges(
  location: Location,
  form: SalonForm,
  postalCodePattern?: string,
): { changes: SalonChanges } | { problem: SalonProblem } {
  // Compare against the same sanitized snapshot so unrelated edits never write back fallbacks.
  const saved = salonForm(location);
  const name = form.name.trim();
  const addressLine = form.addressLine.trim();
  const city = form.city.trim();
  const typedCode = form.postalCode.trim();
  const postalCode =
    typedCode === location.postalCode
      ? typedCode
      : normalizePostalCode(typedCode, postalCodePattern);
  if (!name || name.length > 100) return { problem: 'name' };
  if (!addressLine || addressLine.length > 200) return { problem: 'address' };
  if (!city || city.length > 100) return { problem: 'city' };
  // The server asks for a state in the USA and refuses it anywhere else.
  const state = form.country === 'US' ? form.state : '';
  if (form.country === 'US' && !usState(state)) return { problem: 'state' };
  if (postalCode === null) return { problem: 'postalCode' };
  const changes: SalonChanges = {};
  const typed = form.phone.trim();
  if (typed !== saved.phone.trim()) {
    const phone = typed ? normalizePhone(typed, dialForTimeZone(form.timezone)) : null;
    if (phone !== null && !/^\+[1-9]\d{6,14}$/.test(phone)) return { problem: 'phone' };
    if (phone !== location.phone) changes.phone = phone;
  }
  const description = form.description
    .trim()
    .slice(0, 1000)
    .replace(/[\uD800-\uDBFF]$/u, '');
  const minLeadMinutes = whole(form.minLeadMinutes, 0, WEEK_MINUTES);
  if (minLeadMinutes === null) return { problem: 'lead' };
  const bookingHorizonDays = whole(form.bookingHorizonDays, 1, 365);
  if (bookingHorizonDays === null) return { problem: 'horizon' };
  const clientCancelDeadlineMinutes = whole(form.clientCancelDeadlineMinutes, 0, WEEK_MINUTES);
  if (clientCancelDeadlineMinutes === null) return { problem: 'deadline' };
  const point = parseCoordinates(form.coordinates);
  if (point === 'invalid') return { problem: 'coordinates' };
  if (LEGAL_KEYS.some((key) => form[key].trim().length > LEGAL_MAX)) {
    return { problem: 'legalTooLong' };
  }

  if (name !== location.name) changes.name = name;
  if (addressLine !== location.addressLine) changes.addressLine = addressLine;
  if (city !== location.city) changes.city = city;
  if (state !== saved.state) changes.state = state || null;
  if (postalCode !== location.postalCode) changes.postalCode = postalCode;
  if (description !== saved.description) changes.description = description;
  if (form.settlementMode !== saved.settlementMode) changes.settlementMode = form.settlementMode;
  if (form.countCash !== saved.countCash) changes.countCash = form.countCash;
  if (form.onlineBookingEnabled !== saved.onlineBookingEnabled) {
    changes.onlineBookingEnabled = form.onlineBookingEnabled;
  }
  if (minLeadMinutes !== location.minLeadMinutes) changes.minLeadMinutes = minLeadMinutes;
  if (bookingHorizonDays !== location.bookingHorizonDays) {
    changes.bookingHorizonDays = bookingHorizonDays;
  }
  if (clientCancelDeadlineMinutes !== location.clientCancelDeadlineMinutes) {
    changes.clientCancelDeadlineMinutes = clientCancelDeadlineMinutes;
  }
  if (form.slotStepMinutes !== location.slotStepMinutes) {
    changes.slotStepMinutes = form.slotStepMinutes;
  }
  if (form.handyTimesFirst !== saved.handyTimesFirst) {
    changes.handyTimesFirst = form.handyTimesFirst;
  }
  if (form.askMood !== saved.askMood) changes.askMood = form.askMood;
  if (form.askDrink !== saved.askDrink) changes.askDrink = form.askDrink;
  if (form.askNote !== saved.askNote) changes.askNote = form.askNote;
  const menu = form.drinkMenu.map(({ id, name }) => ({ id, name: name.trim() }));
  const savedMenu = saved.drinkMenu.map(({ id, name }) => ({ id, name }));
  if (JSON.stringify(menu) !== JSON.stringify(savedMenu)) changes.drinkMenu = menu;
  if (!sameSelection(form.drinks, saved.drinks)) changes.drinks = [...new Set(form.drinks)];
  const latitude = point?.latitude ?? null;
  const longitude = point?.longitude ?? null;
  if (formatCoordinates(latitude, longitude) !== saved.coordinates) {
    changes.latitude = latitude;
    changes.longitude = longitude;
  }
  if (!sameSelection(form.languages, saved.languages))
    changes.languages = [...new Set(form.languages)];
  if (form.country !== saved.country) changes.country = form.country;
  if (form.timezone !== saved.timezone) changes.timezone = form.timezone;
  if (form.currency !== saved.currency) changes.currency = form.currency;
  // Only when changed: a salon that took bookings before the texts existed still saves the rest.
  // An emptied text is sent as '' — the server removes it.
  for (const key of LEGAL_KEYS) {
    const text = form[key].trim();
    if (text !== saved[key].trim()) changes[key] = text;
  }
  return { changes };
}

export type SaveProblem = 'legalTexts' | 'changedMeanwhile' | 'other';

/** Why the server refused to save, when the person can do something about it. */
export function saveProblem(error: unknown): SaveProblem {
  if (error instanceof ApiError) {
    if (error.code === 'LEGAL_TEXTS_REQUIRED') return 'legalTexts';
    if (error.code === 'VERSION_CONFLICT') return 'changedMeanwhile';
  }
  return 'other';
}

/** Only the owner and managers see the salon's settings; specialists do not. */
export function maySeeSalon(role: string): boolean {
  return role === 'owner' || role === 'manager';
}
