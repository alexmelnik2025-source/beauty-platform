import type { Locale } from './api';
import { DICTIONARIES, type Dictionary } from './i18n';
import { pluralForm } from './plural';

export const loyaltyWords = {
  pl: DICTIONARIES.pl.loyalty.editor,
  en: DICTIONARIES.en.loyalty.editor,
  uk: DICTIONARIES.uk.loyalty.editor,
  ru: DICTIONARIES.ru.loyalty.editor,
} satisfies Record<Locale, Dictionary['loyalty']['editor']>;

export function loyaltyCount(
  locale: Locale,
  key: keyof Dictionary['loyalty']['counts'],
  n: number,
) {
  const form = pluralForm(locale, n);
  const words = DICTIONARIES[locale].loyalty.counts[key];
  return n + ' ' + words[form === 'one' || form === 'few' ? form : 'other'];
}
