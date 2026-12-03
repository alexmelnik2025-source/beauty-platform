import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { parseValidUntil, voucherAmount, voucherErrorText, voucherStatus } from '../src/vouchers';

describe('voucher sale and payment amounts in hundredths', () => {
  it.each([
    ['', null, null],
    ['0', null, null],
    ['0,01', null, 1],
    ['0,99', null, 99],
    ['1', 100, 100],
    ['49,50', 4950, 4950],
    ['100 000,00', 10_000_000, 10_000_000],
    ['100000.01', null, null],
    ['1,001', null, null],
  ] as const)('%j', (text, sale, payment) => {
    expect(voucherAmount(text, 'sale')).toBe(sale);
    expect(voucherAmount(text, 'payment')).toBe(payment);
  });
});

it('accepts a calendar date and explains a past expiry rejected by the salon', () => {
  expect(parseValidUntil('2024-02-29')).toBe('2024-02-29');
  expect(parseValidUntil('2025-02-29')).toBeUndefined();
  for (const t of Object.values(DICTIONARIES)) {
    expect(voucherErrorText(new ApiError(400, '', 'VOUCHER_DATE_PAST'), t)).toBe(
      t.vouchers.errorDatePast,
    );
    expect(voucherStatus({ status: 'used' }, t)).toBe(t.vouchers.statusUsed);
    expect(voucherStatus({ status: 'expired' }, t)).toBe(t.vouchers.statusExpired);
  }
});
