import { describe, expect, it } from 'vitest';
import { formatPrice } from '../src/day';
import { reportMoney } from '../src/reports';

describe('report money', () => {
  it.each(['pl', 'en', 'uk', 'ru'] as const)(
    'keeps the same hundredths as salon prices in %s',
    (locale) => {
      for (const currency of ['HUF', 'ALL', 'RSD', 'PLN', 'EUR']) {
        const money = reportMoney(currency, locale);
        for (const amount of [1255, -1, 0, 123456]) {
          expect(money(amount)).toBe(formatPrice(amount, currency, locale));
        }
      }
    },
  );

  it('keeps the exact hundredths on a large refund', () => {
    expect(reportMoney('HUF', 'en')(-9_007_199_254_740_981).replace(/\s/g, '')).toBe(
      '-HUF90,071,992,547,409.81',
    );
  });

  it.each([null, undefined, NaN, Infinity])(
    'marks an unavailable amount (%s) separately from zero',
    (value) => {
      const money = reportMoney('PLN', 'ru');
      expect(money(value as number)).toBe('—');
      expect(money(0)).toBe(formatPrice(0, 'PLN', 'ru'));
    },
  );

  it.each([null, undefined, '', 'PL'])(
    'handles an incomplete currency (%s) without guessing',
    (currency) => {
      expect(reportMoney(currency as string, 'pl')(1255)).toBe('—');
    },
  );
});
