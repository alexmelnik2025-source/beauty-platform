import { expect, it } from 'vitest';
import { foundProducts } from '../src/screens/importWords';
import { reportCount } from '../src/screens/reportLabels';

it('counts paid visits even when the client used two payment methods', () => {
  const counts = [1, 2, 5, 11, 21];
  const expected = {
    pl: [
      '1 opłacona wizyta',
      '2 opłacone wizyty',
      '5 opłaconych wizyt',
      '11 opłaconych wizyt',
      '21 opłaconych wizyt',
    ],
    uk: [
      '1 оплачений візит',
      '2 оплачені візити',
      '5 оплачених візитів',
      '11 оплачених візитів',
      '21 оплачений візит',
    ],
    ru: [
      '1 оплаченный визит',
      '2 оплаченных визита',
      '5 оплаченных визитов',
      '11 оплаченных визитов',
      '21 оплаченный визит',
    ],
    en: ['1 paid visit', '2 paid visits', '5 paid visits', '11 paid visits', '21 paid visits'],
  };
  for (const locale of ['pl', 'uk', 'ru', 'en'] as const) {
    expect.soft(counts.map((n) => reportCount(locale, 'paid', n))).toEqual(expected[locale]);
  }
});

it('agrees with the product count in the import preview', () => {
  for (const [n, text] of [
    [1, 'Найден 1 товар'],
    [2, 'Найдено 2 товара'],
    [5, 'Найдено 5 товаров'],
    [11, 'Найдено 11 товаров'],
    [21, 'Найден 21 товар'],
  ] as const) {
    expect.soft(foundProducts('ru', n).split('.')[0]).toBe(text);
  }
});
