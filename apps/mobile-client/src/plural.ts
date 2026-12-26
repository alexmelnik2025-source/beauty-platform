import type { Locale } from './api';

export type PluralForm = 'one' | 'few' | 'many' | 'other';

// Hermes on the phone has no Intl.PluralRules, so the rules are written out here.
// All six languages use 'other' for fractional counts.
export function pluralForm(locale: Locale, count: number): PluralForm {
  if (!Number.isInteger(count)) return 'other';
  const n = Math.abs(count);
  const last = n % 10;
  const lastTwo = n % 100;
  const few = last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  if (locale === 'pl') return n === 1 ? 'one' : few ? 'few' : 'many';
  if (locale === 'uk' || locale === 'ru') {
    if (last === 1 && lastTwo !== 11) return 'one';
    return few ? 'few' : 'many';
  }
  return n === 1 ? 'one' : 'other';
}
