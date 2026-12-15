import { expect, it } from '@jest/globals';
import type { Locale } from '../src/api';
import { LOCALES } from '../src/i18n';
import { homeWords, reviewCount } from '../src/screens/homeWords';

it.each(LOCALES)('provides every home label in %s', (locale) => {
  const words = homeWords(locale);
  const label = expect.stringMatching(/\S/);
  expect(words).toEqual({ location: label, search: label, best: label, cosmetics: label });
});

it.each([
  ['pl', ['1 opinia', '2 opinie', '5 opinii']],
  ['en', ['1 review', '2 reviews', '5 reviews']],
  ['uk', ['1 відгук', '2 відгуки', '5 відгуків']],
  ['ru', ['1 отзыв', '2 отзыва', '5 отзывов']],
  ['tr', ['1 yorum', '2 yorum', '5 yorum']],
  ['sq', ['1 vlerësim', '2 vlerësime', '5 vlerësime']],
] satisfies [Locale, string[]][])('localizes review counts in %s', (locale, forms) => {
  expect([1, 2, 5].map((count) => reviewCount(locale, count))).toEqual(forms);
});
