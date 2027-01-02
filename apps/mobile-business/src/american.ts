import type { Locale } from './api';

/**
 * Salons in the USA: 12-hour clock, American dates and money, weeks from Sunday, states.
 * It follows the time zone of the open salon, never the language alone. Before a salon is open
 * the phone's own zone decides. Everywhere else the app looks exactly as it did.
 * No React Native here — tested in Vitest (test/american.test.ts).
 */

/** The time zones a salon in the USA can choose, from east to west. */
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

const NEAREST: Record<string, UsTimeZone> = {
  'America/Detroit': 'America/New_York',
  'America/Indiana/Knox': 'America/Chicago',
  'America/Indiana/Tell_City': 'America/Chicago',
  'America/Indianapolis': 'America/New_York',
  'America/Fort_Wayne': 'America/New_York',
  'America/Louisville': 'America/New_York',
  'America/Knox_IN': 'America/Chicago',
  'America/Menominee': 'America/Chicago',
  'America/Boise': 'America/Denver',
  'America/Juneau': 'America/Anchorage',
  'America/Sitka': 'America/Anchorage',
  'America/Nome': 'America/Anchorage',
  'America/Metlakatla': 'America/Anchorage',
  'America/Yakutat': 'America/Anchorage',
  'America/Adak': 'Pacific/Honolulu',
};

/** The salon zone for any zone of the USA; undefined outside the USA. */
export function usTimeZone(timeZone: string | null | undefined): UsTimeZone | undefined {
  const zone = typeof timeZone === 'string' ? timeZone.trim() : '';
  const own = US_TIME_ZONES.find((known) => known === zone);
  if (own) return own;
  if (Object.prototype.hasOwnProperty.call(NEAREST, zone)) return NEAREST[zone];
  if (/^America\/(Indiana|Kentucky)\//.test(zone)) return 'America/New_York';
  return zone.startsWith('America/North_Dakota/') ? 'America/Chicago' : undefined;
}

export const isUsTimeZone = (timeZone: string | null | undefined) =>
  usTimeZone(timeZone) !== undefined;

let reader: { american: boolean; poland: boolean; locale: Locale } | undefined;

function phoneZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The app says which salon is open (null = none yet) and in which language it is read. */
export function showFor(timeZone: string | null, locale: Locale, country?: string): void {
  reader = {
    american: isUsTimeZone(timeZone ?? phoneZone()),
    poland: country ? country === 'PL' : timeZone === null || timeZone === 'Europe/Warsaw',
    locale,
  };
}

/** BLIK is a Polish way to pay: only a salon in Poland offers it. */
export const offersBlik = (): boolean => reader?.poland ?? true;

/** The open salon is in the USA; without a zone and a salon — the phone. */
export function inUsa(timeZone?: string): boolean {
  if (timeZone !== undefined) return isUsTimeZone(timeZone);
  return reader?.american ?? false;
}

export const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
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
} as const;

/** "en-US" and "es-US" for a salon in the USA; undefined for everything that stays as it was. */
function usTag(locale: string, timeZone?: string): string | undefined {
  if (locale !== 'en' && locale !== 'es') return undefined;
  return inUsa(timeZone) ? `${locale}-US` : undefined;
}

/** The Intl tag of dates and numbers; without a zone — of the open salon. */
export function intlLocale(locale: Locale, timeZone?: string): string {
  return usTag(locale, timeZone) ?? INTL_LOCALE[locale];
}

/** For places that gave Intl the bare language: only a salon in the USA changes them. */
export function plainLocale(locale: string): string {
  return usTag(locale) ?? locale;
}

/** Whether times are read with AM and PM. */
export function twelveHours(locale: string = reader?.locale ?? 'pl'): boolean {
  return usTag(locale) !== undefined;
}

/** Intl options of a time of day: "3:30 PM" instead of "03:30 PM" for a salon in the USA. */
export function clockOptions(locale: string) {
  return { hour: twelveHours(locale) ? 'numeric' : '2-digit', minute: '2-digit' } as const;
}

const halves = (): [string, string] =>
  reader?.locale === 'es' ? ['a.\u00a0m.', 'p.\u00a0m.'] : ['AM', 'PM'];

/**
 * Times for the eye: every "HH:MM" of a text made by the app becomes "3:30 PM" for a salon in the
 * USA ("09:00–18:30" too). Elsewhere the text is returned untouched. Never for values that go to
 * the server and never for what people typed.
 */
export function clockText(text: string): string {
  if (!twelveHours() || !text) return text;
  const [am, pm] = halves();
  return text.replace(/(?<!\d)([01]\d|2[0-4]):([0-5]\d)(?![\d:])/g, (_, hour: string, minute) => {
    const h = Number(hour) % 24;
    return `${h % 12 || 12}:${minute}\u00a0${h < 12 ? am : pm}`;
  });
}

/** "12.50" → "12,50" for a form field; a salon in the USA keeps the point. */
export function decimalText(amount: string): string {
  return twelveHours() ? amount : amount.replace('.', ',');
}

/** A full hour alone: `otherwise` stays as it is, "3 PM" for a salon in the USA. */
export function hourText(hour: number, otherwise: string): string {
  return twelveHours() ? `${hour % 12 || 12}\u00a0${halves()[hour % 24 < 12 ? 0 : 1]}` : otherwise;
}

/**
 * A typed "3:30 PM", "3pm" or "3:30 p. m." → "15:30" for a salon in the USA. "3:30" alone could be
 * night or afternoon, so it is not a time there (''). Everything else is returned as typed.
 */
export function typedClock(text: string): string {
  if (!twelveHours()) return text;
  const m = /^(0?[1-9]|1[0-2])(?:[:.]?([0-5]\d))?\s*(?:([ap])\.?\s*(?:m\.?)?)?$/i.exec(text.trim());
  if (!m) return text;
  if (!m[3]) return '';
  const hour = (Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${m[2] ?? '00'}`;
}

/** A field for a typed time: letters and room for "12:30 p. m." where AM and PM are written. */
export function clockField() {
  return twelveHours()
    ? ({ inputMode: 'text', maxLength: 11 } as const)
    : ({ inputMode: 'numeric', maxLength: 5 } as const);
}

/** "28.12", or "12/28" in English and Spanish for a salon in the USA. */
export function dayAndMonth(date: string): string {
  const [day, month] = [date.slice(8, 10), date.slice(5, 7)];
  return twelveHours() ? `${month}/${day}` : `${day}.${month}`;
}

/** The sample numbers in hints and errors, American ones for a salon in the USA. */
export function phoneExample(text: string): string {
  return inUsa() ? text.replace(/(\+48 )?600 100 200/, '(212) 555-0123') : text;
}

/** The days of a week as calendars show them (1 = Monday): from Sunday for a salon in the USA. */
export function weekOrder(): number[] {
  return inUsa() ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
}

/** Two letters, the name and the zone most of the state lives in. */
export const US_STATES: readonly { code: string; name: string; timeZone: UsTimeZone }[] = (
  [
    ['AL', 'Alabama', 'America/Chicago'],
    ['AK', 'Alaska', 'America/Anchorage'],
    ['AZ', 'Arizona', 'America/Phoenix'],
    ['AR', 'Arkansas', 'America/Chicago'],
    ['CA', 'California', 'America/Los_Angeles'],
    ['CO', 'Colorado', 'America/Denver'],
    ['CT', 'Connecticut', 'America/New_York'],
    ['DE', 'Delaware', 'America/New_York'],
    ['DC', 'District of Columbia', 'America/New_York'],
    ['FL', 'Florida', 'America/New_York'],
    ['GA', 'Georgia', 'America/New_York'],
    ['HI', 'Hawaii', 'Pacific/Honolulu'],
    ['ID', 'Idaho', 'America/Denver'],
    ['IL', 'Illinois', 'America/Chicago'],
    ['IN', 'Indiana', 'America/New_York'],
    ['IA', 'Iowa', 'America/Chicago'],
    ['KS', 'Kansas', 'America/Chicago'],
    ['KY', 'Kentucky', 'America/New_York'],
    ['LA', 'Louisiana', 'America/Chicago'],
    ['ME', 'Maine', 'America/New_York'],
    ['MD', 'Maryland', 'America/New_York'],
    ['MA', 'Massachusetts', 'America/New_York'],
    ['MI', 'Michigan', 'America/New_York'],
    ['MN', 'Minnesota', 'America/Chicago'],
    ['MS', 'Mississippi', 'America/Chicago'],
    ['MO', 'Missouri', 'America/Chicago'],
    ['MT', 'Montana', 'America/Denver'],
    ['NE', 'Nebraska', 'America/Chicago'],
    ['NV', 'Nevada', 'America/Los_Angeles'],
    ['NH', 'New Hampshire', 'America/New_York'],
    ['NJ', 'New Jersey', 'America/New_York'],
    ['NM', 'New Mexico', 'America/Denver'],
    ['NY', 'New York', 'America/New_York'],
    ['NC', 'North Carolina', 'America/New_York'],
    ['ND', 'North Dakota', 'America/Chicago'],
    ['OH', 'Ohio', 'America/New_York'],
    ['OK', 'Oklahoma', 'America/Chicago'],
    ['OR', 'Oregon', 'America/Los_Angeles'],
    ['PA', 'Pennsylvania', 'America/New_York'],
    ['RI', 'Rhode Island', 'America/New_York'],
    ['SC', 'South Carolina', 'America/New_York'],
    ['SD', 'South Dakota', 'America/Chicago'],
    ['TN', 'Tennessee', 'America/Chicago'],
    ['TX', 'Texas', 'America/Chicago'],
    ['UT', 'Utah', 'America/Denver'],
    ['VT', 'Vermont', 'America/New_York'],
    ['VA', 'Virginia', 'America/New_York'],
    ['WA', 'Washington', 'America/Los_Angeles'],
    ['WV', 'West Virginia', 'America/New_York'],
    ['WI', 'Wisconsin', 'America/Chicago'],
    ['WY', 'Wyoming', 'America/Denver'],
  ] as const
).map(([code, name, timeZone]) => ({ code, name, timeZone }));

export const usState = (code: string | null | undefined) =>
  US_STATES.find((state) => state.code === code);

/** The states for the picker: "Texas (TX)". */
export const US_STATE_OPTIONS = US_STATES.map(({ code, name }) => ({
  value: code,
  label: `${name} (${code})`,
}));

/** "00-001 Warszawa", but "Austin, TX 78701" in the USA. */
export function cityLine(address: {
  city: string;
  postalCode: string;
  state?: string | null;
}): string {
  const { city, postalCode, state } = address;
  return usState(state) ? `${city}, ${state} ${postalCode}` : `${postalCode} ${city}`;
}
