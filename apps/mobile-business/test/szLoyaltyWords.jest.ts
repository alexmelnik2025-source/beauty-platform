import { expect, it } from '@jest/globals';
import { DICTIONARIES } from '../src/i18n';
import { loyaltyWords, loyaltyCount } from '../src/loyaltyWords';

const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

function isGroup(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function checkWords(
  source: Record<string, unknown>,
  translated: Record<string, unknown>,
  polish: boolean,
) {
  expect(Object.keys(translated).sort()).toEqual(Object.keys(source).sort());
  for (const [key, word] of Object.entries(source)) {
    const value = translated[key];
    if (typeof word !== 'string') {
      if (!isGroup(word) || !isGroup(value)) throw new Error(key);
      checkWords(word, value, polish);
    } else {
      if (typeof value !== 'string') throw new Error(key);
      expect(value).toMatch(/\S/);
      expect(placeholders(value)).toEqual(placeholders(word));
      if (!polish && /[a-z]{3}/i.test(word.replace(/\{\w+\}/g, ''))) expect(value).not.toBe(word);
    }
  }
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'has complete loyalty translations and placeholders in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    checkWords(loyaltyWords.pl, loyaltyWords[locale], locale === 'pl');
    checkWords(DICTIONARIES.pl.loyalty, t.loyalty, locale === 'pl');
    checkWords(DICTIONARIES.pl.clients.bonus, t.clients.bonus, locale === 'pl');
  },
);

it('localizes group and product counts including teens and compound numbers', () => {
  expect(loyaltyCount('pl', 'services', 21)).toBe('21 usług');
  expect(loyaltyCount('en', 'services', 1)).toBe('1 service');
  expect(loyaltyCount('uk', 'services', 22)).toBe('22 послуги');
  expect(loyaltyCount('ru', 'products', 22)).toBe('22 выбраны');
  expect(loyaltyCount('ru', 'products', 12)).toBe('12 выбрано');
});
