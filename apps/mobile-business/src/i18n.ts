import { importWords } from './screens/importWords';
import type { CustomerDetail, Locale } from './api';
import { calendarLoadWords } from './locales/calendarLoadWords';
import { en } from './locales/en';
import { de } from './locales/de';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { it } from './locales/it';
import { lt } from './locales/lt';
import { pl, type Dictionary } from './locales/pl';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { uk } from './locales/uk';

function withScreenWords(locale: Locale, words: Dictionary): Dictionary {
  return {
    ...words,
    shop: { ...words.shop, base: { ...words.shop.base, off: importWords[locale].off } },
    week: { ...words.week, open: calendarLoadWords[locale].title },
  };
}

export const DICTIONARIES: Record<Locale, Dictionary> = {
  pl: withScreenWords('pl', pl),
  uk: withScreenWords('uk', uk),
  ru: withScreenWords('ru', ru),
  en: withScreenWords('en', en),
  lt: withScreenWords('lt', lt),
  de: withScreenWords('de', de),
  fr: withScreenWords('fr', fr),
  es: withScreenWords('es', es),
  it: withScreenWords('it', it),
  pt: withScreenWords('pt', pt),
};
export const LOCALES: Locale[] = ['pl', 'uk', 'ru', 'en', 'lt', 'de', 'fr', 'es', 'it', 'pt'];
/** Each language is named in itself on the switcher. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
  lt: 'Lietuvių',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  pt: 'Português',
};

/**
 * The generated types of the API know six languages until the server accepts the newer ones.
 * After packages/api-client is regenerated, remove this and its three uses.
 */
export const apiLocale = (locale: Locale | 'tr' | 'sq') => locale as CustomerDetail['locale'];

/** Restore only a language explicitly selected in the salon app. */
export function pickLocale(saved?: string | null): Locale {
  return LOCALES.find((locale) => locale === saved) ?? 'pl';
}

const PHONE_LOCALES: Locale[] = ['lt', 'de', 'fr', 'es', 'it', 'pt'];

/**
 * The first launch, before anyone chose a language: a phone in one of the new languages opens the
 * app in it ("de-AT" → de). Any other phone, Russian, Ukrainian and English too, opens in Polish,
 * as the owner decided for the salons in Poland (test/nq-business-language.jest.ts).
 */
export function firstLocale(
  tag: string | undefined = Intl.DateTimeFormat().resolvedOptions().locale,
): Locale {
  const language = tag?.toLowerCase().split(/[-_]/)[0];
  return PHONE_LOCALES.find((locale) => locale === language) ?? 'pl';
}

/** "Wysłaliśmy kod na {to}." → fills in {to}. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export type { Dictionary };
