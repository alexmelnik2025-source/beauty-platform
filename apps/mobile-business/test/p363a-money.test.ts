import { describe, expect, it } from 'vitest';
import { visitMoney } from '../src/checkout';
import { currencySign, moneyLocale } from '../src/money';

describe('currency and rounding on a visit', () => {
  it.each([
    [0, '0,00 zł'],
    [0.49, '0,00 zł'],
    [0.5, '0,01 zł'],
    [-0.5, '-0,01 zł'],
    [999_999_999_999.5, '10 000 000 000,00 zł'],
    [-1_234_567_890_123, '-12 345 678 901,23 zł'],
  ] as const)('formats %s grosze with a padded mixed-case PLN code', (grosze, expected) => {
    expect(visitMoney(grosze, '\u00a0pLn ', 'en').replace(/\s/gu, ' ')).toBe(expected);
  });

  it('keeps the original unknown code and the reader’s number format', () => {
    const code = ' ZzZ ';
    expect(currencySign(code)).toBe('ZzZ');
    expect(moneyLocale(code, 'en')).toBe('en');
    expect(visitMoney(-123_456.5, code, 'en')).toBe('-1,234.57\u00a0ZzZ');
  });
});
