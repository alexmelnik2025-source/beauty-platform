import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import {
  commissionChanges,
  commissionSummary,
  parseSteps,
  percentInput,
  percentText,
  stepExample,
} from '../src/commissions';
import { paymentBody, type PaymentMethod } from '../src/payment';
import { fiscalReport, settlementFailure } from '../src/settlement';

describe('specialist commissions', () => {
  it('distinguishes a zero service rate from clearing it and keeps 100% on products', () => {
    const rates = { commissionPercent: null, productCommissionPercent: 0 };
    expect(
      commissionChanges(rates, { commissionPercent: '0,0', productCommissionPercent: '100.0' }),
    ).toEqual({ change: { commissionPercent: 0, productCommissionPercent: 100 } });
    expect(
      commissionChanges({ ...rates, commissionPercent: 0 }, { commissionPercent: ' ' }),
    ).toEqual({ change: { commissionPercent: null } });
  });

  it.each(['pl', 'en', 'uk', 'ru'] as const)(
    'shows a missing server rate as unset in %s',
    (locale) => {
      expect(percentText(undefined, locale)).toBe('—');
      expect(percentInput(undefined, locale)).toBe('');
    },
  );

  it.each([
    [49.9, 0],
    [50, 1],
    [50.1, 1],
  ])('rounds %s percent of one grosz at the half-grosz boundary', (percent, pay) => {
    const { steps } = parseSteps([
      { from: '0', percent: '0' },
      { from: '0,01', percent: String(percent) },
    ]);
    expect(steps).toBeDefined();
    expect(stepExample({ steps: steps!, wholeMonth: true })).toEqual({ amount: 1, pay });
    expect(stepExample({ steps: steps!, wholeMonth: false })).toEqual({ amount: 1, pay: 0 });
  });

  it('has no payout in an empty period', () => {
    expect(commissionSummary([], [])).toEqual({ rows: [], total: 0, payout: 0 });
  });

  it('matches tips by id even for namesakes at opposite rates', () => {
    const visit = {
      displayName: 'Alex',
      completed: 1,
      paid: 1,
      revenueGrosze: 101,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
    };
    const summary = commissionSummary(
      [
        { ...visit, id: 'a', commissionPercent: 0, commissionGrosze: 0 },
        { ...visit, id: 'b', commissionPercent: 100, commissionGrosze: 101 },
      ],
      [{ id: 'b', displayName: 'Alex', visits: 1, tipsGrosze: 7 }],
    );
    expect(summary).toMatchObject({
      rows: [
        { id: 'a', percent: 0, commission: 0, tips: 0 },
        { id: 'b', percent: 100, commission: 101, tips: 7 },
      ],
      total: 101,
      payout: 108,
    });
  });
});

describe('settlement and payment', () => {
  it('compares the split in whole grosze and rejects even a one-grosz shortfall', () => {
    expect(fiscalReport('0,30', true, '0.10', '0,20')).toEqual({
      totalGrosze: 30,
      servicesGrosze: 10,
      productsGrosze: 20,
    });
    expect(fiscalReport('0,31', true, '0.10', '0,20')).toBeNull();
    expect(fiscalReport('0', true, '0', '0')).toEqual({
      totalGrosze: 0,
      servicesGrosze: 0,
      productsGrosze: 0,
    });
  });

  it('refreshes after a conflicting retry even when the response mentions a voucher', () => {
    const error = new ApiError(422, '', 'IDEMPOTENCY_KEY_REUSED', [
      { path: 'voucherCode', message: 'Changed' },
    ]);
    expect(settlementFailure(error, false)).toBe('refresh');
    expect(settlementFailure(new Error('Offline'), true)).toBe('refresh');
  });

  it('omits an unknown method without clearing it or losing other payment fields', () => {
    const futureMethod = 'wallet' as PaymentMethod;
    expect(paymentBody(7, true, futureMethod, 1, 'note')).toStrictEqual({
      version: 7,
      paid: true,
      bonusGrosze: 1,
      paymentNote: 'note',
    });
    expect(paymentBody(7, true, null)).toStrictEqual({ version: 7, paid: true, method: null });
    expect(paymentBody(7, false, futureMethod, 1, 'note')).toStrictEqual({
      version: 7,
      paid: false,
    });
  });
});
