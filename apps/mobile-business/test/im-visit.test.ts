import { describe, expect, it } from 'vitest';
import { parseTip, tipInput } from '../src/tip';
import { couponCode } from '../src/visitCoupons';
import { visitVoucherAmount, voucherAmount } from '../src/vouchers';

describe('amounts entered on the visit card', () => {
  it.each(['1 2,50', '1\t234.50', '12,3 4', '12\n50', '9 99 99,99'])(
    'rejects misplaced spaces in %j for both tips and voucher payments',
    (text) => {
      expect(parseTip(text)).toBeNull();
      expect(voucherAmount(text, 'payment')).toBeNull();
    },
  );

  it.each([' ', '\u00a0', '\u202f'])(
    'keeps the last grosz with thousands separator %j',
    (space) => {
      const paid = parseTip(`99${space}999,99`);
      expect(paid).toBe(9_999_999);
      const remaining = visitVoucherAmount(10_000_000, paid!);
      expect(remaining).toBe('0,01');
      expect(voucherAmount(remaining, 'payment')).toBe(1);
      expect(parseTip(tipInput(paid!))).toBe(paid);
    },
  );
});

describe('coupon presented on a visit', () => {
  it.each(['ab12 cd34', 'ab12cd34', 'AB12‑CD34'])(
    'matches the printed offer when the draft was entered as %j',
    (input) => expect(couponCode(input)).toBe('AB12-CD34'),
  );

  it.each(['A-BC', 'A-B-C', 'ßB12CD34'])('refuses incomplete or ambiguous code %j', (input) => {
    expect(couponCode(input)).toBeNull();
  });
});
