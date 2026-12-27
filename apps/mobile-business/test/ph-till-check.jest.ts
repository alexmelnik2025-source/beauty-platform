import { expect, test } from '@jest/globals';
import type { TillCheck } from '../src/api';
import { pl } from '../src/locales/pl';
import { parseTerminalAmount, tillWarnings } from '../src/tillCheck';

test('distinguishes a cleared terminal total from zero and invalid input', () => {
  expect(parseTerminalAmount(' ')).toBeNull();
  expect(parseTerminalAmount('0')).toBe(0);
  expect(parseTerminalAmount('1 234,05')).toBe(123405);
  expect(parseTerminalAmount('1234.05')).toBe(123405);
  for (const invalid of ['-2', '1,234', '1000000.01']) {
    expect(parseTerminalAmount(invalid)).toBeUndefined();
  }
});

test('only reports differences flagged by the server, with their sign and threshold', () => {
  const side = { countedGrosze: 2500, expectedGrosze: 2500, differenceGrosze: 0, warning: false };
  const check: TillCheck = {
    date: '2026-12-08',
    currency: 'PLN',
    thresholdGrosze: 1000,
    cash: side,
    card: side,
    week: {
      from: '2026-12-07',
      to: '2026-12-08',
      countedDays: 1,
      warningDays: 0,
      cashDifferenceGrosze: 0,
      cardDifferenceGrosze: 0,
    },
  };
  const money = (n: number) => `${n / 100} zł`;
  expect(tillWarnings(check, pl, money)).toEqual([]);
  check.cash = { ...side, warning: true, differenceGrosze: -1100 };
  expect(tillWarnings(check, pl, money)).toEqual([
    'Uwaga: różnica w gotówce −11 zł — więcej niż 10 zł. Sprawdź kasę.',
  ]);
  check.card = { ...side, warning: true, differenceGrosze: 1200 };
  expect(tillWarnings(check, pl, money)[1]).toBe(
    'Uwaga: terminal różni się o +12 zł — więcej niż 10 zł. Sprawdź płatności kartą.',
  );
});

test('reads terminal totals from Arabic keyboards and rejects malformed groups', () => {
  expect(parseTerminalAmount('٠')).toBe(0);
  expect(parseTerminalAmount('١٬٢٣٤٫٠١')).toBe(123401);
  expect(parseTerminalAmount('۱۲۳۴,۰۱')).toBe(123401);
  expect(parseTerminalAmount('١٬٢٣')).toBeUndefined();
});
