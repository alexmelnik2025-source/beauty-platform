import { expect, it } from 'vitest';
import type {
  GiftVoucherDetails,
  GiftVoucherList,
  LoyaltyAccount,
  VisitVoucherPayments,
} from '../src/api';
import { checkAdjustment, parseAdjustment } from '../src/clientBonus';
import {
  hasCounterPayment,
  hasNewVoucherPayment,
  isVoucherPaymentListed,
  paymentListed,
  saleListed,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherAmount,
} from '../src/vouchers';

it.each(['1 2,50', '−1\n2', '1,0 1'])('does not join stray digits in %s', (input) => {
  expect(parseAdjustment(input, 'Bonus')).toEqual({ ok: false, problem: 'points' });
});

it.each([' ', '\u00a0', '\u202f'])('accepts grouped amounts with %j', (space) => {
  expect(parseAdjustment('− 1' + space + '000,29', 'Bonus')).toEqual({
    ok: true,
    points: -1000.29,
    reason: 'Bonus',
  });
});

it('keeps the last grosz distinct from a fully paid visit', () => {
  expect(voucherAmount('1,15', 'sale')).toBe(115);
  expect(visitVoucherAmount(115, 114)).toBe('0,01');
  expect(voucherAmount('0,01', 'payment')).toBe(1);
  expect(visitVoucherLeft(115, 115)).toBe(0);
  expect(visitVoucherAmount(115, 115)).toBe('');
  expect(voucherAmount('0,00', 'payment')).toBeNull();
});

const attempt = { request: 'sale', key: 'key', amountGrosze: 115, priorSale: 'old' };

it('does not infer a sale from a missing previous voucher', () => {
  expect(saleListed({ vouchers: [] } as unknown as GiftVoucherList, attempt)).toBe(false);
});

it('requires a new payment ID to confirm a counter payment', () => {
  const uses = [
    { amountGrosze: 115, appointmentId: null, undoneDate: null },
  ] as GiftVoucherDetails['uses'];
  expect(hasCounterPayment(uses, { amountGrosze: 115, priorIds: [] })).toBe(false);
  expect(paymentListed(uses, { ...attempt, priorIds: [] })).toBe(false);
});

it('requires a new payment ID to confirm a visit payment', () => {
  const ledger = {
    totalGrosze: 115,
    payments: [{ voucherId: 'v', amountGrosze: 115, undoneDate: null }],
  } as VisitVoucherPayments;
  const visit = { voucherId: 'v', amountGrosze: 115, priorUseIds: new Set<string>() };
  expect(hasNewVoucherPayment(ledger, visit)).toBe(false);
  expect(isVoucherPaymentListed(ledger, visit)).toBe(false);
});

it('requires a transaction ID even when a deduction leaves zero', () => {
  const before = { ids: [], balance: 0.29, points: -0.29, reason: 'Bonus' };
  const entry = { type: 'adjust', points: -0.29, note: 'Bonus' };
  const account = (id?: string) =>
    ({ balance: 0, transactions: [{ ...entry, id }] }) as LoyaltyAccount;
  expect(checkAdjustment(before, account())).toBe('unknown');
  expect(checkAdjustment(before, account('new'))).toBe('applied');
});
