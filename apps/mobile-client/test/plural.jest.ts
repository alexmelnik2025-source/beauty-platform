import { BrowserPluralRules } from './phoneIntl';
import { expect, it } from '@jest/globals';
import { pluralForm } from '../src/plural';
import { reviewCount } from '../src/screens/homeWords';
import { marketSummary } from '../src/screens/marketWords';

it('chooses Polish, Ukrainian and Russian forms without Intl.PluralRules', () => {
  const counts = [1, 2, 5, 11, 12, 21, 22, 25, 101, 112];
  expect(counts.map((n) => pluralForm('pl', n))).toEqual([
    'one',
    'few',
    'many',
    'many',
    'many',
    'many',
    'few',
    'many',
    'many',
    'many',
  ]);
  for (const locale of ['uk', 'ru'] as const) {
    expect(counts.map((n) => pluralForm(locale, n))).toEqual([
      'one',
      'few',
      'many',
      'many',
      'many',
      'one',
      'few',
      'many',
      'one',
      'many',
    ]);
  }
  expect([0, 1, 2].map((n) => pluralForm('en', n))).toEqual(['other', 'one', 'other']);
});

it('matches Intl.PluralRules where the browser has it', () => {
  for (const locale of ['pl', 'uk', 'ru', 'en'] as const) {
    for (let n = 0; n <= 130; n += 1) {
      expect(pluralForm(locale, n)).toBe(new BrowserPluralRules(locale).select(n));
    }
  }
});

it('renders review counts and the market summary without Intl.PluralRules', () => {
  expect(reviewCount('pl', 1)).toBe('1 opinia');
  expect(reviewCount('pl', 3)).toBe('3 opinie');
  expect(reviewCount('pl', 5)).toBe('5 opinii');
  expect(reviewCount('ru', 21)).toBe('21 отзыв');
  expect(reviewCount('uk', 22)).toBe('22 відгуки');
  expect(reviewCount('en', 2)).toBe('2 reviews');
  expect(() => marketSummary('pl', 4)).not.toThrow();
});

it.each([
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
] as const)('matches cardinal forms on the phone for %s', (locale) => {
  const rules = new BrowserPluralRules(locale === 'pt' ? 'pt-PT' : locale);
  // The dictionaries have no separate form for 0 (Latvian) and for 2 (Slovenian).
  const kept: Record<string, string> = { zero: 'other', two: 'few' };
  for (const count of [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 100, 101, 111, 112, -1, 1.5]) {
    expect({ count, form: pluralForm(locale, count) }).toEqual({
      count,
      form: kept[rules.select(count)] ?? rules.select(count),
    });
  }
});
