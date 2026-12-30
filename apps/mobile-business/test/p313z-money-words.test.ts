import { expect, it } from 'vitest';
import { visitMoney } from '../src/checkout';
import { currencySign, moneyLocale } from '../src/money';
import { promoMoney } from '../src/promoCodes';

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps the Polish amount and sign for padded PLN in %s',
  (locale) => {
    expect(promoMoney(1250, ' PLN\u00a0', locale)).toBe('12,50 zł');
    expect(visitMoney(1250, ' pln ', locale)).toBe('12,50\u00a0zł');
  },
);

it('removes surrounding spaces without changing the reader locale for other codes', () => {
  expect(moneyLocale(' EUR ', 'en-GB')).toBe('en-GB');
  expect(currencySign(' EUR ')).toBe('EUR');
});

it('handles a missing currency without guessing a currency for the amount', () => {
  expect(moneyLocale(undefined, 'uk-UA')).toBe('uk-UA');
  expect(currencySign(null)).toBe('');
});
