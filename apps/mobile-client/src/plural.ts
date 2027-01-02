import type { Locale } from './api';

export type PluralForm = 'one' | 'few' | 'many' | 'other';

// Hermes on the phone has no Intl.PluralRules, so the rules are written out here.
// Fractional counts use 'other', except in the languages named below.
export function pluralForm(locale: Locale, count: number): PluralForm {
  const n = Math.abs(count);
  if (locale === 'fr' && n < 2) return 'one';
  if (!Number.isInteger(count)) {
    if (['lt', 'cs', 'sk'].includes(locale)) return 'many';
    if (['ro', 'sl'].includes(locale)) return 'few';
    return locale === 'da' && n < 2 ? 'one' : 'other';
  }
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
  // Czech and Slovak: 1 / 2–4 / the rest. Croatian: 1, 21 / 2–4, 22–24 / the rest.
  if (locale === 'cs' || locale === 'sk')
    return n === 1 ? 'one' : n >= 2 && n <= 4 ? 'few' : 'other';
  if (locale === 'hr') return last === 1 && lastTwo !== 11 ? 'one' : few ? 'few' : 'other';
  // Slovenian counts by the last two digits; its form for 2 is not kept apart from 3 and 4.
  if (locale === 'sl')
    return lastTwo === 1 ? 'one' : lastTwo >= 2 && lastTwo <= 4 ? 'few' : 'other';
  // Romanian: 1 / 0, 2–19, 101–119 / the rest, which takes "de". Latvian: 1, 21, but not 11.
  if (locale === 'ro')
    return n === 1 ? 'one' : n === 0 || (lastTwo > 0 && lastTwo < 20) ? 'few' : 'other';
  if (locale === 'lv') return last === 1 && lastTwo !== 11 ? 'one' : 'other';
  return n === 1 ? 'one' : 'other';
}
