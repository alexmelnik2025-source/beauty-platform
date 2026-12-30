import { describe, expect, it } from 'vitest';
import { paymentNoticeAmount } from '../src/paymentNotice';
import { compactVoucherCode, voucherLookupCode } from '../src/voucherCode';

describe('printed voucher codes', () => {
  it('counts only letters and digits toward the minimum length', () => {
    const input = ' a\u202fB-\t0z\n';
    expect(compactVoucherCode(input)).toBe('AB0Z');
    expect(voucherLookupCode(input)).toBe('AB-0Z');
  });

  it('drops dashes only when the lookup segment would exceed 20 characters', () => {
    const printed = 'abcd-1234-efgh-5678z';
    expect(voucherLookupCode(printed)).toBe('ABCD-1234-EFGH-5678Z');
    expect(voucherLookupCode(printed + '9')).toBe('ABCD1234EFGH5678Z9');
    expect(voucherLookupCode(printed + '901')).toBe('ABCD1234EFGH5678Z901');
  });

  it.each([' - - ', 'a-b 3', 'ab/cd', 'abßcd', '\u0430BCD', '12345678901234567890-1'])(
    'rejects invalid input %j before lookup',
    (input) => {
      expect(compactVoucherCode(input)).toBeNull();
      expect(voucherLookupCode(input)).toBeNull();
    },
  );
});

describe('payment notice details', () => {
  const unknownStatus = { path: 'status', message: 'FUTURE_STATUS' };
  const amount = { path: 'amountGrosze', message: '1250' };
  const currency = { path: 'currency', message: 'PLN' };

  it('ignores unknown statuses and requires both disclosed fields', () => {
    expect(paymentNoticeAmount([unknownStatus])).toBeNull();
    expect(paymentNoticeAmount([unknownStatus, currency])).toBeNull();
    expect(paymentNoticeAmount([currency, unknownStatus, amount])).toEqual({
      value: 1250,
      currency: 'PLN',
    });
  });

  it.each([
    ['1 250', 'PLN'],
    ['1250 ', 'PLN'],
    ['1250', ' PLN'],
    ['1250', 'Pln'],
  ])('does not repair malformed payment details %j and %j', (value, unit) => {
    expect(
      paymentNoticeAmount([
        { ...amount, message: value },
        { ...currency, message: unit },
      ]),
    ).toBeNull();
  });
});
