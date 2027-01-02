import type { Locale } from './api';
import type { DayCount } from './locales/dayCount';
import { de } from './locales/de';
import { en } from './locales/en';
import { EN_US } from './locales/enUS';
import { es } from './locales/es';
import { ES_US } from './locales/esUS';
import { fr } from './locales/fr';
import { it } from './locales/it';
import { lt } from './locales/lt';
import { pl, type Dictionary } from './locales/pl';
import { pt } from './locales/pt';
import { lv } from './locales/lv';
import { et } from './locales/et';
import { cs } from './locales/cs';
import { sk } from './locales/sk';
import { nl } from './locales/nl';
import { ro } from './locales/ro';
import { bg } from './locales/bg';
import { hr } from './locales/hr';
import { sl } from './locales/sl';
import { da } from './locales/da';
import { sv } from './locales/sv';
import { fi } from './locales/fi';
import { el } from './locales/el';
import { hu } from './locales/hu';
import { ru } from './locales/ru';
import { sq } from './locales/sq';
import { tr } from './locales/tr';
import { uk } from './locales/uk';
import { pluralForm } from './plural';
import { americanWords } from './us';

export const DICTIONARIES: Record<Locale, Dictionary> = {
  pl,
  uk,
  ru,
  en: americanWords(en, EN_US),
  tr,
  sq,
  lt,
  de,
  fr,
  es: americanWords(es, ES_US),
  it,
  pt,
  lv,
  et,
  cs,
  sk,
  nl,
  ro,
  bg,
  hr,
  sl,
  da,
  sv,
  fi,
  el,
  hu,
};
export const LOCALES: Locale[] = [
  'pl',
  'uk',
  'ru',
  'en',
  'tr',
  'sq',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
];
/** Each language is named in itself on the switcher. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
  tr: 'Türkçe',
  sq: 'Shqip',
  lt: 'Lietuvių',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  pt: 'Português',
  lv: 'Latviešu',
  et: 'Eesti',
  cs: 'Čeština',
  sk: 'Slovenčina',
  nl: 'Nederlands',
  ro: 'Română',
  bg: 'Български',
  hr: 'Hrvatski',
  sl: 'Slovenščina',
  da: 'Dansk',
  sv: 'Svenska',
  fi: 'Suomi',
  el: 'Ελληνικά',
  hu: 'Magyar',
};

/** Use the profile language when supported, otherwise Polish. */
export function appLocale(value: string): Locale {
  return (LOCALES as string[]).includes(value) ? (value as Locale) : 'pl';
}

/** The phone's language if we have it (e.g. "uk-UA" → uk, "be" → ru), otherwise Polish. */
export function pickLocale(tag: string | undefined): Locale {
  const lang = (tag ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  if ((LOCALES as string[]).includes(lang)) return lang as Locale;
  if (lang === 'be') return 'ru';
  return 'pl';
}

function dayTemplate(message: DayCount, days: string | undefined): string {
  // The same rules as for the other counted words: 21 is "день" and "dieną", 11 is not.
  const form = pluralForm(message.locale, Number(days));
  return form === 'one' ? message.one : form === 'few' ? message.few : message.other;
}

/** "Wysłaliśmy kod na {email}." → fills in {email}. */
export function fill(text: string | DayCount, values: Record<string, string>): string {
  const template = typeof text === 'string' ? text : dayTemplate(text, values.days);
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export type { Dictionary };
