import { expect, it } from 'vitest';
import { ApiError, type GiftVoucherOrder, type VisitVoucherPayments } from '../src/api';
import { pl } from '../src/locales/pl';
import { findOrders, payableOrder } from '../src/voucherOrders';
import {
  hasNewVoucherPayment,
  isVoucherPaymentListed,
  voucherProblem,
  voucherRefusal,
  voucherText,
} from '../src/vouchers';

it.each([
  [1, 'Zostało 0,01 zł z 50,00 zł'],
  [0, 'Zostało 0,00 zł z 50,00 zł'],
] as const)(
  'shares the actual balance when %i grosz remains after redemption',
  (balanceGrosze, expected) => {
    const voucher = {
      code: 'ABCD1234',
      amountGrosze: 5000,
      balanceGrosze,
      recipient: null,
      validUntil: null,
    };
    const message = voucherText(voucher, 'Salon', pl, 'PLN', 'pl');
    expect(message.split('\n')[1]?.replace(/\s/g, ' ')).toBe(expected);
  },
);

it('reports expiry consistently if the voucher expires between lookup and payment', () => {
  expect(voucherProblem('active', pl)).toBe('');
  const refusal = voucherRefusal(new ApiError(409, 'expired', 'VOUCHER_EXPIRED'), pl);
  expect(refusal).toBe(pl.vouchers.errorExpired);
  expect(voucherProblem('expired', pl)).toBe(refusal);
});

it('does not credit a replayed partial payment to a second attempt for the same amount', () => {
  const payment = {
    id: 'first',
    voucherId: 'voucher',
    amountGrosze: 1251,
    code: 'ABCD1234',
    date: '2027-01-01',
    time: '12:00',
    byName: null,
    undoneDate: null,
  };
  const receipt: VisitVoucherPayments = { payments: [payment], totalGrosze: 1251 };
  const attempt = {
    voucherId: payment.voucherId,
    amountGrosze: 1251,
    priorUseIds: new Set([payment.id]),
  };
  expect(isVoucherPaymentListed(receipt, attempt)).toBe(false);
  expect(hasNewVoucherPayment(receipt, attempt)).toBe(false);

  const second = { ...payment, id: 'second', time: '12:01' };
  const updated = { payments: [payment, second], totalGrosze: 2502 };
  expect(isVoucherPaymentListed(updated, attempt)).toBe(true);
  expect(hasNewVoucherPayment(updated, attempt)).toBe(true);

  const reversed = {
    payments: [payment, { ...second, undoneDate: payment.date }],
    totalGrosze: 1251,
  };
  expect(isVoucherPaymentListed(reversed, attempt)).toBe(true);
  expect(hasNewVoucherPayment(reversed, attempt)).toBe(false);
});

it('only offers waiting orders for payment when the same client also has an unknown order status', () => {
  const waiting: GiftVoucherOrder = {
    id: 'waiting',
    number: 4821,
    clientName: 'Anna',
    amountGrosze: 5000,
    gift: true,
    date: '2027-01-01',
    time: '12:00',
    status: 'waiting',
  };
  const unknown = {
    ...waiting,
    id: 'other',
    number: 4822,
    status: 'processing' as GiftVoucherOrder['status'],
  };
  const payable = [unknown, waiting].filter(payableOrder);
  expect(findOrders(payable, 'Anna')).toEqual([waiting]);
  expect(findOrders(payable, '4822')).toEqual([]);
});
