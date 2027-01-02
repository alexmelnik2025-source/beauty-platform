import { describe, expect, it } from 'vitest';
import { ApiError, type GiftVoucher, type GiftVoucherDetails, type TillClose } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { movementAppeared } from '../src/tillClose';
import { usCardWords } from '../src/usGiftCards';
import {
  hasCounterPayment,
  paymentListed,
  voucherErrorText,
  voucherLine,
  voucherText,
} from '../src/vouchers';

const card: GiftVoucher = {
  id: 'a',
  code: 'ABCD1234',
  status: 'active',
  soldDate: '2027-01-01',
  soldByName: null,
  recipient: 'Ann',
  note: null,
  paymentMethod: 'cash',
  cancelledAt: null,
  validUntil: null,
  amountGrosze: 8000,
  balanceGrosze: 402,
};
const use: GiftVoucherDetails['uses'][number] = {
  id: 'u1',
  amountGrosze: 402,
  note: null,
  date: '2027-01-01',
  time: '12:00',
  byName: 'Olga',
  undoneDate: null,
  undoneByName: null,
  appointmentId: null,
};

describe('gift cards in the USA', () => {
  it.each(Object.entries(usCardWords))('has complete words in %s', (locale, words) => {
    for (const [key, text] of Object.entries(words)) {
      expect(text.trim(), key).toBe(text);
      expect(text, key).not.toBe('');
      expect((text.match(/\{\w+\}/g) ?? []).join(), key).toBe(
        ['ask', 'yes', 'done', 'undoAsk', 'undone'].includes(key) ? '{amount}' : '',
      );
    }
    const t = DICTIONARIES[locale as keyof typeof usCardWords];
    expect(t.vouchers.editHint.startsWith(words.editHint)).toBe(true);
  });

  it('says "No expiration" only when the server says there cannot be an end', () => {
    const line = (neverExpires?: true) =>
      voucherLine({ ...card, neverExpires }, DICTIONARIES.en, 'USD', 'en');
    expect(line(true)).toContain('No expiration');
    expect(line()).toContain('No end date');
    expect(
      voucherText({ ...card, neverExpires: true }, 'Joe', DICTIONARIES.en, 'USD', 'en'),
    ).toContain('\nNo expiration');
  });

  it('does not take the rest given in cash for a payment whose answer was lost', () => {
    const attempt = { amountGrosze: 402, priorIds: [], request: '', key: '' };
    expect(hasCounterPayment([use], attempt)).toBe(true);
    expect(paymentListed([use], attempt)).toBe(true);
    const cash = [{ ...use, cashOut: true as const }];
    expect(hasCounterPayment(cash, attempt)).toBe(false);
    expect(paymentListed(cash, attempt)).toBe(false);

    const row: TillClose['movements'][number] = {
      id: 'm1',
      kind: 'out',
      amountGrosze: 402,
      note: 'x',
      createdByName: 'Olga',
      createdAt: '2027-01-01T12:00:00Z',
    };
    const pending = { ids: [], kind: 'out' as const, amountGrosze: 402, note: 'x' };
    expect(movementAppeared([row], pending)).toBe(true);
    expect(movementAppeared([{ ...row, voucherCode: 'ABCD1234' }], pending)).toBe(false);
  });

  it('explains that the balance is another one now', () => {
    const t = DICTIONARIES.ru;
    for (const code of ['VOUCHER_BALANCE_CHANGED', 'VOUCHER_CASH_OUT_LIMIT'])
      expect(voucherErrorText(new ApiError(409, '', code), t)).toBe(t.checkout.voucherChanged);
  });
});
