import { afterEach, describe, expect, it } from 'vitest';
import { showFor } from '../src/american';
import { checkoutAmounts, splitMoney, tipShare, US_TIPS, visitMoney } from '../src/checkout';
import { LOCALES } from '../src/i18n';
import { usTipWords } from '../src/screens/usTipWords';
import { parseTip, tipInput } from '../src/tip';

afterEach(() => showFor('Europe/Warsaw', 'pl'));
const nbsp = '\u00a0';

describe('tips at checkout of a salon in the USA', () => {
  it('are the shares of the approved picture: $50 of services and $24 of products', () => {
    expect(US_TIPS.map((n) => tipShare(7400, n))).toEqual([1110, 1332, 1480]);
  });

  it.each([
    [0, 18, 0],
    [-500, 20, 0],
    [1, 15, 0],
    [3, 18, 1],
    [50, 15, 8],
    [3333, 15, 500],
    [3333, 18, 600],
    [4999, 20, 1000],
    [10_000_000, 18, 1_800_000],
  ])('%i cents, %i%% → %i, to the cent', (bill, percent, tip) => {
    expect(tipShare(bill, percent)).toBe(tip);
  });

  it('are counted after the discounts, with the products, whatever was prepaid', () => {
    const sums = checkoutAmounts(5000, 2400, '10', 1000, 20, 500, true);
    expect(sums.tip).toBe(1280);
    expect(sums.total).toBe(5000 - 1000 + 2400 - 1000 - 500 + 1280);
  });

  it('stay a share of the services alone elsewhere', () => {
    expect(checkoutAmounts(5000, 2400, '10', 0, 10).tip).toBe(400);
  });

  it('take a typed amount as it is', () => {
    expect(checkoutAmounts(5000, 2400, '', 0, '7.25', 0, true).tip).toBe(725);
  });
});

describe('dollars at checkout', () => {
  it('have the sign in front in English and Spanish', () => {
    expect(visitMoney(1332, 'USD', 'en')).toBe('$13.32');
    expect(visitMoney(-1332, 'USD', 'es')).toBe('-$13.32');
    expect(splitMoney(8000, 4050, 'USD', 'en')).toBe('$80 + $40.50');
  });

  it('leave other money alone', () => {
    expect(visitMoney(1332, 'PLN', 'en')).toBe(`13,32${nbsp}zł`);
    expect(visitMoney(1332, 'EUR', 'en')).toBe(`13.32${nbsp}EUR`);
    expect(splitMoney(8000, 4050, 'PLN', 'pl')).toBe(`80 + 40,50${nbsp}zł`);
  });

  it('a saved tip comes back with a point, and a comma in Europe', () => {
    expect(tipInput(1550)).toBe('15,50');
    showFor('America/New_York', 'en');
    expect(tipInput(1550)).toBe('15.50');
    expect(parseTip(tipInput(1550))).toBe(1550);
  });
});

it('the buttons are named in every language', () => {
  for (const locale of LOCALES) {
    const { other, none, tip } = usTipWords[locale];
    expect(new Set([other, none, tip]).size, locale).toBe(3);
  }
});
