import type { Locale } from './api';
import { calendarLoadWords } from './locales/calendarLoadWords';
import { en } from './locales/en';
import { pl, type Dictionary } from './locales/pl';
import { ru } from './locales/ru';
import { uk } from './locales/uk';

function withCalendarLoad(locale: Locale, words: Dictionary): Dictionary {
  return { ...words, week: { ...words.week, open: calendarLoadWords[locale].title } };
}

export const DICTIONARIES: Record<Locale, Dictionary> = {
  pl: withCalendarLoad('pl', pl),
  uk: withCalendarLoad('uk', uk),
  ru: withCalendarLoad('ru', ru),
  en: withCalendarLoad('en', en),
};
export const LOCALES: Locale[] = ['pl', 'uk', 'ru', 'en'];
/** Each language is named in itself on the switcher. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
};

/** Restore only a language explicitly selected in the salon app. */
export function pickLocale(saved?: string | null): Locale {
  return LOCALES.find((locale) => locale === saved) ?? 'pl';
}

/** "Wysłaliśmy kod na {to}." → fills in {to}. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export type { Dictionary };
