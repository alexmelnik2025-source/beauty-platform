import { expect, it, jest } from '@jest/globals';
import { marketPrice } from '../src/shop';
import { formatPrice } from '../src/format';

it('keeps market units and the offer currency without phone-incompatible Intl APIs', () => {
  expect(Intl.NumberFormat.prototype.formatToParts).toBeUndefined();
  expect(Intl.PluralRules).toBeUndefined();
  expect(Intl.RelativeTimeFormat).toBeUndefined();
  expect(Intl.DisplayNames).toBeUndefined();
  expect(typeof Intl.DateTimeFormat.prototype.formatToParts).toBe('function');
  const market = { currency: 'EUR', currencyPrecision: 3, defaultLanguage: 'lv' };
  expect(marketPrice(1234, 'EUR', 'pl', market)).toBe('1,234 €');
  expect(marketPrice(123, 'EUR', 'en', { ...market, currencyPrecision: 0 })).toBe('123 €');
  expect(marketPrice(1234, 'PLN', 'en', market)).toBe('12,34 zł');
  expect(marketPrice(1234, 'ZZZ', 'en')).toBe('12.34 ZZZ');
  expect(formatPrice(Number.MAX_SAFE_INTEGER, 'PLN', 'pl').replace(/\s/g, '')).toBe(
    '90071992547409,91zł',
  );
  expect(formatPrice(-Number.MAX_SAFE_INTEGER, 'KWD', 'en').replace(/\s/g, '')).toBe(
    '-KWD90,071,992,547,409.910',
  );
  expect(formatPrice(Number.MAX_SAFE_INTEGER, 'JPY', 'en')).toBe('JP¥90,071,992,547,410');
});

it('falls back to the standard symbol when Hermes rejects narrowSymbol', () => {
  const NumberFormat = Intl.NumberFormat;
  const spy = jest.spyOn(Intl, 'NumberFormat').mockImplementation((locale, options) => {
    if (options?.currencyDisplay === 'narrowSymbol') throw new RangeError();
    return new NumberFormat(locale, options);
  });
  try {
    expect(marketPrice(1234, 'USD', 'en')).toBe('12.34 $');
    expect(marketPrice(1234, 'PLN', 'en')).toBe('12.34 zł');
    expect(marketPrice(1234, 'EUR', 'en')).toBe('12.34 €');
  } finally {
    spy.mockRestore();
  }
});
