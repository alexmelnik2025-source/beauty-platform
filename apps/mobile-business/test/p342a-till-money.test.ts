import { describe, expect, it } from 'vitest';
import type { SalonReport, TillClose } from '../src/api';
import { currencySign, moneyLocale } from '../src/money';
import { reportMoney } from '../src/reports';
import { tillOf } from '../src/till';

const date = '2026-12-31';
const report = {
  from: date,
  to: date,
  scope: 'location',
  location: { currency: 'PLN' },
  totals: { completed: 1, paid: 1, revenueGrosze: 99 },
  payments: [{ method: 'cash', paid: 1, revenueGrosze: 99 }],
  tips: { totalGrosze: 0 },
} as SalonReport;
const empty = {
  ...report,
  payments: [],
  totals: { ...report.totals, completed: 0, paid: 0, revenueGrosze: 0 },
};
const close = {
  date,
  currency: 'PLN',
  visitsCashGrosze: 0,
  vouchersCashGrosze: 0,
  otherPayments: [
    {
      method: 'card',
      visits: 0,
      visitsGrosze: 0,
      productsGrosze: 0,
      vouchers: 0,
      vouchersGrosze: 0,
      totalGrosze: 0,
    },
  ],
} as TillClose;

describe('day till in whole grosze', () => {
  it('hides an empty till even with a zero payment row', () => {
    expect(tillOf(empty, date, close)).toBeNull();
  });

  it('keeps a free visit and a one-grosz sale without visits', () => {
    const free = { ...empty, totals: { ...empty.totals, completed: 1, paid: 1 } };
    expect(tillOf(free, date, close)).toMatchObject({ revenueGrosze: 0, unpaid: 0 });
    expect(tillOf(empty, date, { ...close, vouchersCashGrosze: 1 })?.revenueGrosze).toBe(1);
  });

  it.each([-1, 0.5, '99', Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid report amounts and ignores invalid closings (%j)',
    (value) => {
      const amount = value as number;
      expect(
        tillOf({ ...report, totals: { ...report.totals, revenueGrosze: amount } }, date),
      ).toBeNull();
      expect(
        tillOf({ ...report, payments: [{ method: 'card', paid: 1, revenueGrosze: amount }] }, date),
      ).toBeNull();
      expect(tillOf(report, date, { ...close, visitsCashGrosze: amount })).toEqual(
        tillOf(report, date),
      );
    },
  );

  it('keeps the last safe grosz and falls back to visits on overflow', () => {
    const large = {
      ...close,
      visitsCashGrosze: Number.MAX_SAFE_INTEGER - 1,
      vouchersCashGrosze: 1,
    };
    expect(tillOf(report, date, large)?.revenueGrosze).toBe(Number.MAX_SAFE_INTEGER);
    expect(tillOf(report, date, { ...large, bonusesGrosze: 1 })).toEqual(tillOf(report, date));
  });
});

describe('salon money display', () => {
  it('treats a non-text currency from the API as missing', () => {
    const code = 985 as unknown as string;
    expect(currencySign(code)).toBe('');
    expect(moneyLocale(code, 'en-GB')).toBe('en-GB');
  });

  it.each([
    [99.49, '0,99 zł'],
    [99.5, '1,00 zł'],
    [-99.5, '-1,00 zł'],
    [Number.MAX_SAFE_INTEGER, '90 071 992 547 409,91 zł'],
    [-Number.MAX_SAFE_INTEGER, '-90 071 992 547 409,91 zł'],
  ] as const)('formats %s grosze to the nearest grosz in Polish for PLN', (amount, expected) => {
    expect(reportMoney('PLN', 'en')(amount).replace(/\s/g, ' ')).toBe(expected);
  });
});
