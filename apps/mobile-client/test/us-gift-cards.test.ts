import { describe, expect, it } from 'vitest';
import type { ClientVoucher, Locale } from '../src/api';
import { buyWords } from '../src/screens/voucher/buyWords';
import { usCardWords } from '../src/screens/voucher/usCardWords';
import { voucherShare } from '../src/voucherBuy';

const card: ClientVoucher = {
  id: 'a',
  code: 'ABCD1234',
  status: 'active',
  salonName: 'Joe',
  salonSlug: 'joe',
  currency: 'USD',
  amountGrosze: 8000,
  balanceGrosze: 8000,
  validUntil: null,
  soldDate: '2027-01-01',
  orderId: null,
  gift: { to: 'Ann', from: null, message: null },
  canGive: true,
  uses: [],
};

describe('gift cards of salons in the USA', () => {
  it.each(Object.keys(buyWords) as Locale[])('the shared message has no date in %s', (locale) => {
    const { noExpiration, cashOut } = usCardWords[locale];
    expect(cashOut.trim()).not.toBe('');
    const last = voucherShare({ ...card, neverExpires: true }, locale)
      .message.split('\n')
      .at(-1)!;
    const plain = voucherShare(card, locale).message.split('\n').at(-1)!;
    expect(plain).toContain('—');
    expect(last).not.toContain('—');
    expect(last).toContain(`ABCD 1234. ${noExpiration}. `);
    // How to add it to the app stays word for word.
    expect(last.split(`${noExpiration}. `)[1]).toBe(plain.slice(plain.indexOf('. ') + 2));
  });

  it('is written the American way in English', () => {
    expect(voucherShare({ ...card, neverExpires: true }, 'en').message).toContain(
      'Code: ABCD 1234. No expiration. Add the voucher',
    );
  });
});
