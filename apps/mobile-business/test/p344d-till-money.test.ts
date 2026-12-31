import { describe, expect, it } from 'vitest';
import type { TillCheck } from '../src/api';
import { formatPrice } from '../src/day';
import { pl } from '../src/locales/pl';
import { currencySign, moneyLocale } from '../src/money';
import {
  isGrosze,
  isTillAmount,
  parseTerminalAmount,
  parseTillAmount,
  tillWarnings,
} from '../src/tillCheck';

const money = (grosze: number) => formatPrice(grosze, 'pLn', 'en').replace(/\s/gu, ' ');

describe('till amounts in zloty', () => {
  it.each([
    [100.49, '1,00 zł'],
    [100.5, '1,01 zł'],
    [-100.5, '-1,01 zł'],
    [999.5, '10,00 zł'],
  ] as const)('rounds %s grosze for display', (amount, expected) => {
    expect(money(amount)).toBe(expected);
  });

  it.each(['PLN1', 'PL N', 'xPLN', '  '])('does not infer zloty from %j', (code) => {
    expect(moneyLocale(code, 'en-GB')).toBe('en-GB');
    expect(currencySign(code)).toBe(code.trim());
  });

  it.each([
    ['۰۰٫۰۰', 0, '0,00 zł'],
    ['٠٫٢٩', 29, '0,29 zł'],
    ['۹۹۹٬۹۹۹٫۹۹', 99_999_999, '999 999,99 zł'],
    ['١٬٠٠٠٬٠٠٠٫٠', 100_000_000, '1 000 000,00 zł'],
  ] as const)('preserves every grosz from %s through display', (text, expected, label) => {
    const cash = parseTillAmount(text);
    expect(cash).toBe(expected);
    expect(parseTerminalAmount(text)).toBe(expected);
    expect(money(cash!)).toBe(label);
  });

  it.each(['٠٫٠٠٥', '۱٬۰۰۰٬۰۰۰٫۰۱', '١٢\n٣٤٥٫٦٧'])(
    'rejects %j without rounding or clearing the terminal',
    (text) => {
      expect(parseTillAmount(text)).toBeNull();
      expect(parseTerminalAmount(text)).toBeUndefined();
    },
  );

  it('accepts signed safe integers for differences and only nonnegative ones for counts', () => {
    expect(isGrosze(Number.MIN_SAFE_INTEGER)).toBe(true);
    expect(isTillAmount(Number.MIN_SAFE_INTEGER)).toBe(false);
    expect(isTillAmount(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isTillAmount(0)).toBe(true);
    for (const value of [
      Number.MAX_SAFE_INTEGER + 1,
      Number.MIN_SAFE_INTEGER - 1,
      '0',
      0.5,
      NaN,
      Infinity,
    ]) {
      expect(isGrosze(value)).toBe(false);
      expect(isTillAmount(value)).toBe(false);
    }
  });
});

function side(differenceGrosze: number, warning = true) {
  return {
    expectedGrosze: 1000,
    countedGrosze: 1000 + differenceGrosze,
    differenceGrosze,
    warning,
  };
}

const date = '2026-12-31';
const check: TillCheck = {
  date,
  currency: 'PLN',
  thresholdGrosze: 99,
  cash: side(100),
  card: side(-100),
  week: {
    from: date,
    to: date,
    countedDays: 1,
    warningDays: 1,
    cashDifferenceGrosze: 100,
    cardDifferenceGrosze: -100,
  },
};

describe('cash and card discrepancy warnings', () => {
  it('compares each side separately even when the differences cancel out', () => {
    expect(tillWarnings({ ...check, thresholdGrosze: 100 }, pl, money)).toEqual([]);
    expect(tillWarnings(check, pl, money)).toEqual([
      'Uwaga: różnica w gotówce +1,00 zł — więcej niż 0,99 zł. Sprawdź kasę.',
      'Uwaga: terminal różni się o −1,00 zł — więcej niż 0,99 zł. Sprawdź płatności kartą.',
    ]);
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN])(
    'ignores an invalid threshold of %s grosze',
    (thresholdGrosze) => {
      expect(tillWarnings({ ...check, thresholdGrosze }, pl, money)).toEqual([]);
    },
  );

  it.each([side(100, false), side(99.5), side(NaN), side(Number.MAX_SAFE_INTEGER + 1)])(
    'keeps the terminal warning when cash cannot trigger one (%j)',
    (cash) => {
      expect(tillWarnings({ ...check, cash }, pl, money)).toEqual([
        'Uwaga: terminal różni się o −1,00 zł — więcej niż 0,99 zł. Sprawdź płatności kartą.',
      ]);
    },
  );
});
