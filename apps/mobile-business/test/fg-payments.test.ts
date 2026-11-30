import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { todayIn } from '../src/day';
import { pl } from '../src/locales/pl';
import { parseTip } from '../src/tip';
import { couponCode } from '../src/visitCoupons';
import {
  endsSoon,
  parseValidUntil,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherErrorText,
} from '../src/vouchers';

describe('visit amounts in integer grosze', () => {
  it('adds tenths exactly and reads the grouped amount pasted at the till', () => {
    expect([parseTip('0,1'), parseTip('0,2')]).toEqual([10, 20]);
    expect(visitVoucherAmount(30, parseTip('0,1')! + parseTip('0,2')!)).toBe('');
    expect(parseTip('1 000,50')).toBe(100_050);
    expect(parseTip('100 000,00')).toBe(10_000_000);
  });

  it.each(['15,555', '-0,01', '100 000,01', '9007199254740993'])(
    'refuses an invalid amount %s without rounding',
    (input) => expect(parseTip(input)).toBeNull(),
  );

  it('keeps the last grosz even near the safe integer limit', () => {
    expect(visitVoucherAmount(Number.MAX_SAFE_INTEGER, 1)).toBe('90071992547409,90');
    expect(visitVoucherLeft(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1)).toBe(1);
    expect(visitVoucherAmount(Number.MAX_SAFE_INTEGER + 1, 1)).toBe('');
  });

  it.each([100_050, 100_051])('has no balance to collect after %i grosze in vouchers', (paid) => {
    expect(visitVoucherLeft(100_050, paid)).toBe(0);
    expect(visitVoucherAmount(100_050, paid)).toBe('');
  });
});

describe('voucher validity in the salon calendar', () => {
  it.each([
    ['2026-03-29T22:00:00Z', '2026-03-29', '2026-03-30', '2026-04-29', '2026-04-30'],
    ['2026-10-25T23:00:00Z', '2026-10-25', '2026-10-26', '2026-11-25', '2026-11-26'],
  ])(
    'includes local midnight after the clock change at %s',
    (instant, past, today, cutoff, later) => {
      expect(todayIn('Europe/Warsaw', new Date(instant))).toBe(today);
      expect(parseValidUntil(' ' + today + ' ')).toBe(today);
      const soon = (date: string) => endsSoon({ status: 'active', validUntil: date }, cutoff);
      expect([soon(past), soon(today), soon(cutoff), soon(later)]).toEqual([
        false,
        true,
        true,
        false,
      ]);
      expect(endsSoon({ status: 'expired', validUntil: today }, cutoff)).toBe(false);
    },
  );

  it('distinguishes an impossible date from the server rejecting a past date', () => {
    expect(parseValidUntil('2028-02-29')).toBe('2028-02-29');
    expect(parseValidUntil('2026-02-29')).toBeUndefined();
    expect(voucherErrorText(new ApiError(400, '', 'VOUCHER_DATE_PAST'), pl)).toBe(
      pl.vouchers.errorDatePast,
    );
  });
});

describe('a coupon presented at the till', () => {
  it('accepts a lowercase code and a pasted nonbreaking hyphen', () => {
    expect(couponCode(' k7 qm\u00a0‑ 4xTb ')).toBe('K7QM-4XTB');
  });
  it.each(['К7QM-4XTB', 'K7QМ-4XTB', 'АВСР', 'abßd', '----', '-ABCD', 'AB--CD'])(
    'rejects invalid characters or separators in %s',
    (code) => expect(couponCode(code)).toBeNull(),
  );
});
