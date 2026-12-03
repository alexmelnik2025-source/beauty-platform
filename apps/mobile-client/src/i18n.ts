import type { Locale } from './api';
import type { DayCount } from './locales/dayCount';
import { en } from './locales/en';
import { pl, type Dictionary } from './locales/pl';
import { ru } from './locales/ru';
import { sq } from './locales/sq';
import { tr } from './locales/tr';
import { uk } from './locales/uk';

export const DICTIONARIES: Record<Locale, Dictionary> = { pl, uk, ru, en, tr, sq };
export const LOCALES: Locale[] = ['pl', 'uk', 'ru', 'en', 'tr', 'sq'];
/** Each language is named in itself on the switcher. */
export const LANGUAGE_NAMES: Record<Locale, string> = {
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
  en: 'English',
  tr: 'Türkçe',
  sq: 'Shqip',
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
  const count = Number(days);
  if (count === 1) return message.one;
  // Day limits are whole numbers. In Ukrainian and Russian, 21, 22 and 25
  // follow 1, 2 and 5, while 11–14 always take the plural.
  if (message.locale === 'uk' || message.locale === 'ru') {
    const lastTwo = count % 100;
    const last = count % 10;
    if (lastTwo < 11 || lastTwo > 14) {
      if (last === 1) return message.one;
      if (last >= 2 && last <= 4) return message.few;
    }
  }
  return message.other;
}

/** "Wysłaliśmy kod na {email}." → fills in {email}. */
export function fill(text: string | DayCount, values: Record<string, string>): string {
  const template = typeof text === 'string' ? text : dayTemplate(text, values.days);
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export type { Dictionary };
