import { expect, it } from 'vitest';
import type { GiftVoucherList } from '../src/api';
import {
  newestSale,
  saleListed,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherAmount,
} from '../src/vouchers';

it.each(['', '  ', '-1', '-0,01', '1.001', '1,0.1'])('rejects %j for both operations', (text) => {
  expect(voucherAmount(text, 'payment')).toBeNull();
  expect(voucherAmount(text, 'sale')).toBeNull();
});

it('round trips every remaining grosz below the minimum sale', () => {
  for (let left = 1; left < 100; left++) {
    const paid = 10_000_000 - left;
    const input = visitVoucherAmount(10_000_000, paid);
    expect(visitVoucherLeft(10_000_000, paid)).toBe(left);
    expect(voucherAmount(input, 'payment')).toBe(left);
    expect(voucherAmount(input, 'sale')).toBeNull();
  }
});

it.each([null, 0.5, Number.MAX_SAFE_INTEGER + 1])(
  'does not report an invalid price %s as paid',
  (due) => {
    expect(visitVoucherLeft(due, 1)).toBeNull();
    expect(visitVoucherAmount(due, 1)).toBe('');
  },
);

it('distinguishes no payment from full coverage and overpayment', () => {
  expect(visitVoucherLeft(1, 0)).toBeNull();
  expect(visitVoucherAmount(1, 0)).toBe('0,01');
  expect(visitVoucherLeft(1, 1)).toBe(0);
  expect(visitVoucherLeft(1, 2)).toBe(0);
  expect(visitVoucherLeft(-1, 1)).toBe(0);
  expect(visitVoucherAmount(1, 2)).toBe('');
});

it.each([-100, 0, 100.5])(
  'does not infer a new sale after a malformed face value of %s grosze',
  (amountGrosze) => {
    const snapshot = (value: number) =>
      ({ vouchers: [{ id: 'existing', amountGrosze: value }] }) as GiftVoucherList;
    const priorSale = newestSale(snapshot(amountGrosze), 100);
    expect(
      saleListed(snapshot(100), { request: 'sale', key: 'key', amountGrosze: 100, priorSale }),
    ).toBe(false);
  },
);
