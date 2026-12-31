import { expect, it } from 'vitest';
import type { ClientVoucher } from '../src/api';
import { LOCALES } from '../src/i18n';
import { buyWords } from '../src/screens/voucher/buyWords';
import { typedAmount, voucherShare, type VoucherOffer } from '../src/voucherBuy';

const offer = { presetsGrosze: [2000], minGrosze: 5000, maxGrosze: 200000, validMonths: 12 };

it.each([null, undefined, {}, { ...offer, minGrosze: -100 }])(
  'does not authorize a custom amount from %j',
  (bad) => {
    expect(typedAmount('10', bad as VoucherOffer)).toBeNull();
  },
);

it('keeps explicit presets independent of missing limits and rejects malformed grouping', () => {
  const partial = { presetsGrosze: offer.presetsGrosze } as VoucherOffer;
  expect(typedAmount('20', partial)).toBe(2000);
  expect(typedAmount('50', partial)).toBeNull();
  expect(typedAmount('2 00', offer)).toBeNull();
  expect(typedAmount('2 000', offer)).toBe(200000);
});

it.each(LOCALES)('never shares a rounded or non-positive voucher value in %s', (locale) => {
  for (const amountGrosze of [0, -100, 100.5]) {
    const voucher = {
      amountGrosze,
      currency: 'PLN',
      code: 'ABCD1234',
      salonName: 'Studio',
    } as ClientVoucher;
    const message = voucherShare(voucher, locale).message;
    expect(message.split('\n')[0]).toBe(buyWords[locale].gift + ' — · Studio');
    expect(message).toContain('ABCD 1234');
  }
});
