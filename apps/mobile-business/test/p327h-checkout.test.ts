import { expect, it } from 'vitest';
import { checkoutAmounts, splitMoney, splitVoucher, visitMoney } from '../src/checkout';

it.each([
  [9, 5, 0],
  [10, 5, 1],
  [11, 5, 1],
  [14, 10, 1],
  [15, 10, 2],
  [16, 10, 2],
] as const)('rounds a tip on %i grosze at %i%% after the discount', (net, rate, tip) => {
  const bill = checkoutAmounts(net + 1, 23, '0,01', 5, rate);
  expect(bill).toEqual({
    net,
    discount: 1,
    due: net + 18,
    tip,
    total: net + 18 + tip,
    validDiscount: true,
  });
});

it('preserves zero and rejects a discount exceeding the unpaid service by one grosz', () => {
  const paid = checkoutAmounts(101, 0, '0.01', 100, '0,00');
  expect(paid).toEqual({ net: 100, discount: 1, due: 0, tip: 0, total: 0, validDiscount: true });
  expect(splitVoucher(100, paid.due, paid.total)).toEqual({ voucher: 0, rest: 0 });
  expect(visitMoney(paid.total, 'PLN', 'pl')).toBe('0,00\u00a0zł');
  expect(checkoutAmounts(101, 50, '0,02', 100, 0).validDiscount).toBe(false);
  expect(checkoutAmounts(0, 0, '', 0, 10)).toMatchObject({ total: 0, tip: 0, validDiscount: true });
});

it('keeps the whole tip on one tender even a grosz short of full coverage', () => {
  const { due, total } = checkoutAmounts(1005, 101, '', 100, 10);
  expect(total).toBe(1107);
  const split = (balance: number) => splitVoucher(balance, due, total);
  expect(split(0)).toEqual({ voucher: 0, rest: 1107 });
  expect(split(1005)).toEqual({ voucher: 1005, rest: 102 });
  const { voucher, rest } = split(1106);
  expect([voucher, rest]).toEqual([1006, 101]);
  expect(splitMoney(voucher, rest, 'PLN', 'pl')).toBe('10,06 + 1,01\u00a0zł');
  expect(split(1107)).toEqual({ voucher: 1107, rest: 0 });
});
