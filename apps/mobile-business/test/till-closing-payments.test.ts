import { describe, expect, it } from 'vitest';
import type { SalonReport, TillClose } from '../src/api';
import { requireTillReport } from '../src/tillClose';
import { tillOf } from '../src/till';

const date = '2026-11-30';
const report = {
  from: date,
  to: date,
  location: { currency: 'PLN' },
  scope: 'location',
  totals: { completed: 2, paid: 1, revenueGrosze: 9000 },
  payments: [{ method: 'cash', paid: 1, revenueGrosze: 9000 }],
  tips: { totalGrosze: 1500 },
} as SalonReport;

// A 90 zł visit with a 45 zł product, 50 zł redeemed, and two new vouchers sold.
const close: TillClose = {
  date,
  currency: 'PLN',
  visitsCashGrosze: 8500,
  visitsProductsGrosze: 4500,
  visitsVoucherGrosze: 5000,
  vouchersCashGrosze: 10000,
  otherPayments: [
    {
      method: 'card',
      visits: 0,
      visitsGrosze: 0,
      productsGrosze: 0,
      vouchers: 1,
      vouchersGrosze: 5000,
      totalGrosze: 5000,
    },
  ],
  expectedCashGrosze: 20500,
  cashInGrosze: 2000,
  cashOutGrosze: 0,
  movements: [],
  close: null,
  unclosedDay: null,
};

describe('salon day takings', () => {
  it('shows a card refund even on a day without any receipts', () => {
    const refund = {
      ...close.otherPayments[0]!,
      vouchers: 0,
      vouchersGrosze: -5001,
      totalGrosze: -5001,
    };
    const drawer = {
      ...close,
      visitsCashGrosze: 0,
      vouchersCashGrosze: 0,
      otherPayments: [refund],
    };
    const day = {
      ...report,
      payments: [],
      totals: { ...report.totals, completed: 0, paid: 0, revenueGrosze: 0 },
    };
    expect(tillOf(day, date, requireTillReport(drawer, date))).toMatchObject({
      revenueGrosze: -5001,
      methods: [{ method: 'card', revenueGrosze: -5001 }],
    });
    expect(() =>
      requireTillReport({ ...drawer, otherPayments: [{ ...refund, totalGrosze: -50.5 }] }, date),
    ).toThrow();
  });

  it('shows a day that only gave back the cash of a visit of an earlier month', () => {
    const drawer = {
      ...close,
      visitsCashGrosze: -7500,
      vouchersCashGrosze: 0,
      bonusesGrosze: -1000,
      otherPayments: [],
    };
    const day = {
      ...report,
      payments: [{ ...report.payments[0]!, method: 'cash' as const, revenueGrosze: -7500 }],
      totals: { ...report.totals, completed: 0, paid: 0, revenueGrosze: -8500 },
    };
    expect(tillOf(day, date, requireTillReport(drawer, date))).toMatchObject({
      revenueGrosze: -8500,
      methods: [
        { method: 'cash', revenueGrosze: -7500 },
        { method: 'bonusy', revenueGrosze: -1000 },
      ],
    });
  });

  it('matches the closing till by method, with unpaid visits and tips shown separately', () => {
    expect(tillOf(report, date, close)).toMatchObject({
      revenueGrosze: 23500,
      methods: [
        { method: 'cash', revenueGrosze: 18500 },
        { method: 'card', revenueGrosze: 5000 },
      ],
      unpaid: 1,
      tipsGrosze: 1500,
    });
  });

  it('leaves the sales tax of a salon in the USA out of the takings', () => {
    const taxed = {
      ...close,
      salesTaxCashGrosze: 198,
      otherPayments: [{ ...close.otherPayments[0]!, salesTaxGrosze: 400 }],
    };
    expect(tillOf(report, date, taxed)).toMatchObject({
      revenueGrosze: 23500 - 598,
      methods: [
        { method: 'cash', revenueGrosze: 18302 },
        { method: 'card', revenueGrosze: 4600 },
      ],
    });
  });

  it('includes bonus-paid services and products in day takings without adding them to cash', () => {
    const bonusPayment = {
      method: 'bonusy',
      paid: 1,
      serviceGrosze: 2000,
      productsGrosze: 350,
    } as const;
    const day = { ...report, bonusPayment };
    expect(tillOf(day, date, { ...close, bonusesGrosze: 2350 })).toMatchObject({
      revenueGrosze: 25850,
    });
    expect(tillOf(day, date)?.methods).toContainEqual({ method: 'bonusy', revenueGrosze: 2350 });
  });

  it('sorts known methods by amount and adds payments without a method last', () => {
    const unknown = { method: 'unknown', paid: 1, revenueGrosze: 8000 } as const;
    const till = tillOf({ ...report, payments: [...report.payments, unknown] }, date, {
      ...close,
      visitsCashGrosze: 0,
      vouchersCashGrosze: 0,
    });
    expect(till?.methods).toEqual([
      { method: 'card', revenueGrosze: 5000 },
      { method: 'cash', revenueGrosze: 0 },
      unknown,
    ]);
    expect(till?.revenueGrosze).toBe(13000);
  });

  it('shows a voucher sale even without visits, and hides a day with only cash movements', () => {
    const empty = {
      ...report,
      payments: [],
      totals: { ...report.totals, completed: 0, paid: 0, revenueGrosze: 0 },
    };
    const noSales = { ...close, visitsCashGrosze: 0, vouchersCashGrosze: 0, otherPayments: [] };
    expect(tillOf(empty, date, { ...noSales, vouchersCashGrosze: 2500 })?.revenueGrosze).toBe(2500);
    expect(tillOf(empty, date, noSales)).toBeNull();
  });

  it('uses the visit report for own earnings or when the closing till for the day is unavailable', () => {
    const own: SalonReport = { ...report, scope: 'own' };
    expect(tillOf(own, date, close)).toEqual(tillOf(own, date));
    expect(tillOf(report, date, { ...close, date: '2026-11-29' })).toEqual(tillOf(report, date));
    expect(tillOf(report, date, null)?.revenueGrosze).toBe(9000);
  });
});
