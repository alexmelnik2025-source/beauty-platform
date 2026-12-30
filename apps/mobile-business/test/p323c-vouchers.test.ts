import { describe, expect, it } from 'vitest';
import { ApiError, type GiftVoucher, type GiftVoucherList } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import {
  endsSoon,
  newestSale,
  saleListed,
  voucherAmount,
  voucherCheckLink,
  voucherLine,
  voucherProblem,
  voucherRefusal,
  voucherStatus,
  voucherText,
} from '../src/vouchers';

it.each([
  ['0,00', null, null],
  ['0.01', null, 1],
  ['1,01', 101, 101],
  ['99\u202f999,99', 9_999_999, 9_999_999],
  ['100\u00a0000.00', 10_000_000, 10_000_000],
  ['100000,01', null, null],
  ['9007199254740993', null, null],
] as const)('checks the sale and payment limits for %s', (input, sale, payment) => {
  expect(voucherAmount(input, 'sale')).toBe(sale);
  expect(voucherAmount(input, 'payment')).toBe(payment);
});

const voucher = {
  code: 'ABCD1234',
  recipient: null,
  amountGrosze: 10_000_000,
  balanceGrosze: 1,
  validUntil: null,
};
const pl = DICTIONARIES.pl;

describe.each([
  ['pl', 'Zostało %s z %s', 'Nieważna'],
  ['en', '%s left of %s', 'Expired'],
  ['uk', 'Залишилося %s з %s', 'Минув'],
  ['ru', 'Осталось %s из %s', 'Истёк'],
] as const)('%s voucher wording', (locale, pattern, expired) => {
  const t = DICTIONARIES[locale];
  it('uses the same balance wording in the list and message', () => {
    for (const units of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
      const row = { ...voucher, balanceGrosze: units * 100 };
      const phrase = pattern
        .replace('%s', formatPrice(row.balanceGrosze, 'PLN', locale))
        .replace('%s', formatPrice(row.amountGrosze, 'PLN', locale));
      expect(voucherLine(row, t, 'PLN', locale)).toBe(phrase + ' · ' + t.vouchers.noEnd);
      expect(voucherText(row, 'Salon', t, 'PLN', locale).split('\n')).toContain(phrase);
    }
  });
  it('explains an expired voucher before and after submission', () => {
    expect(voucherStatus({ status: 'expired' }, t)).toBe(expired);
    expect(voucherProblem('expired', t)).toBe(t.vouchers.errorExpired);
    expect(voucherRefusal(new ApiError(409, '', 'VOUCHER_EXPIRED'), t)).toBe(
      t.vouchers.errorExpired,
    );
  });
});

it('counts only real active dates in the salon window across leap day', () => {
  const soon = (validUntil: string, until = '2028-03-15') =>
    endsSoon({ status: 'active', validUntil }, until);
  expect(soon('2028-02-13')).toBe(false);
  expect(soon('2028-02-14')).toBe(true);
  expect(soon('2028-02-29')).toBe(true);
  expect(endsSoon({ status: 'expired', validUntil: '2028-02-29' }, '2028-03-15')).toBe(false);
  expect(soon('2028-02-30')).toBe(false);
  expect(soon('2028-02-29', 'unknown')).toBe(false);
});

it.each([undefined, '', 'bad date', '2027-02-29'])(
  'does not promise unlimited validity or invent a day for %j',
  (validUntil) => {
    const row = { ...voucher, validUntil } as GiftVoucher;
    expect(voucherLine(row, pl, 'PLN', 'pl')).toMatch(/ · —$/);
    expect(voucherText(row, 'Salon', pl, 'PLN', 'pl').split('\n').at(-1)).toBe('—');
  },
);

it('keeps a missing balance distinct from zero even in the shared message', () => {
  const row = { ...voucher, balanceGrosze: null } as unknown as GiftVoucher;
  expect(voucherLine(row, pl, 'PLN', 'pl')).toMatch(/^Zostało — z /);
  expect(voucherText(row, 'Salon', pl, 'PLN', 'pl')).toContain('Zostało — z ');
});

it.each([
  {},
  { vouchers: [null] },
  { vouchers: [{ amountGrosze: 100 }] },
  { vouchers: [{ id: 'old' }] },
])('does not infer a new sale from an incomplete snapshot %j', (snapshot) => {
  const priorSale = newestSale(snapshot as GiftVoucherList, 100);
  const refreshed = { vouchers: [{ id: 'old', amountGrosze: 100 }] } as GiftVoucherList;
  expect(saleListed(refreshed, { request: 'sale', key: 'key', amountGrosze: 100, priorSale })).toBe(
    false,
  );
  expect(priorSale).toBeUndefined();
});

it('omits the check link when the response has no code', () => {
  const row = { ...voucher, code: undefined } as unknown as GiftVoucher;
  const link = voucherCheckLink('https://example.com', row.code);
  const message = voucherText(row, 'Salon', pl, 'PLN', 'pl', link);
  expect(message).not.toMatch(/undefined|https:/);
  expect(message).toContain('—');
  expect(link).toBe('');
});

it('does not present a missing status as payable', () => {
  const row = {} as GiftVoucher;
  expect(voucherStatus(row, pl)).toBe('—');
  expect(voucherProblem(row.status, pl)).toBe(pl.error.generic);
});
