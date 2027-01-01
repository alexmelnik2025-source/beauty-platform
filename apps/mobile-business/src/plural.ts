import type { Locale } from './api';

export type PluralForm = 'one' | 'few' | 'many' | 'other';

// Hermes on the phone has no Intl.PluralRules, so the rules are written out here.
// pl, uk, ru: one / few / many; lt: one (1, 21) / few (2–9, 22–29) / other (10–20, 30);
// fr: 0 and 1 are both "one"; the rest: one / other.
export function pluralForm(locale: Locale, count: number): PluralForm {
  const n = Math.abs(Math.trunc(count));
  const last = n % 10;
  const lastTwo = n % 100;
  const few = last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  if (locale === 'pl') return n === 1 ? 'one' : few ? 'few' : 'many';
  if (locale === 'uk' || locale === 'ru') {
    if (last === 1 && lastTwo !== 11) return 'one';
    return few ? 'few' : 'many';
  }
  if (locale === 'lt') {
    if (last === 0 || (lastTwo >= 11 && lastTwo <= 19)) return 'other';
    return last === 1 ? 'one' : 'few';
  }
  if (locale === 'fr') return n <= 1 ? 'one' : 'other';
  return n === 1 ? 'one' : 'other';
}
