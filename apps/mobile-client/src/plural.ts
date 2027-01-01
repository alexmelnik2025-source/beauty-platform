import type { Locale } from './api';

export type PluralForm = 'one' | 'few' | 'many' | 'other';

// Hermes on the phone has no Intl.PluralRules, so the rules are written out here.
// Fractional counts use 'other', except in Lithuanian ('many') and French (below 2: 'one').
export function pluralForm(locale: Locale, count: number): PluralForm {
  const n = Math.abs(count);
  if (locale === 'fr' && n < 2) return 'one';
  if (!Number.isInteger(count)) return locale === 'lt' ? 'many' : 'other';
  const last = n % 10;
  const lastTwo = n % 100;
  const few = last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  if (locale === 'pl') return n === 1 ? 'one' : few ? 'few' : 'many';
  if (locale === 'uk' || locale === 'ru') {
    if (last === 1 && lastTwo !== 11) return 'one';
    return few ? 'few' : 'many';
  }
  if (locale === 'lt') {
    if (last === 0 || (lastTwo > 10 && lastTwo < 20)) return 'other';
    return last === 1 ? 'one' : 'few';
  }
  return n === 1 ? 'one' : 'other';
}
