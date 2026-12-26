import { expect, test } from '@playwright/test';
import { formatPrice, formatServicePrice } from '../lib/time';

/**
 * Prices are always in hundredths of the salon's currency. Intl rounds forint and lek to whole
 * units by default, which would show 450,50 Ft as 451 Ft.
 */
const plain = (s: string) => s.replace(/\s/g, ' ');
const digits = (s: string) => s.match(/\d+/g);

for (const currency of ['HUF', 'ALL']) {
  test(`keeps the hundredths of ${currency} in every language`, () => {
    for (const tag of ['pl-PL', 'en-GB', 'uk-UA', 'ru-RU', 'sq-AL', 'tr-TR', 'hu-HU']) {
      for (const amount of [1, 45000, 45050, 45099]) {
        const expected = (amount / 100).toFixed(2).split('.');
        const price = formatPrice(amount, currency, tag);
        expect(digits(price), `${currency} ${tag}: ${price}`).toEqual(expected);
        const service = formatServicePrice(amount, currency, tag);
        expect(digits(service), `${currency} ${tag}: ${service}`).toEqual(
          amount % 100 === 0 ? [expected[0]] : expected,
        );
      }
    }
  });
}

test('zloty still reads the Polish way for every reader', () => {
  for (const tag of ['pl-PL', 'en-GB', 'hu-HU']) {
    expect(plain(formatPrice(4500, 'PLN', tag))).toBe('45,00 zł');
    expect(plain(formatPrice(123450, 'PLN', tag))).toBe('1234,50 zł');
    expect(plain(formatServicePrice(12000, 'PLN', tag))).toBe('120 zł');
    expect(plain(formatServicePrice(9950, 'PLN', tag))).toBe('99,50 zł');
  }
  expect(formatPrice(4500, 'EUR', 'en-GB')).toBe('€45.00');
  expect(formatServicePrice(4500, 'EUR', 'en-GB')).toBe('€45');
});
