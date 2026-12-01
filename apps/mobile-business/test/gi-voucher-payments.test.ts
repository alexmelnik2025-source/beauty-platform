import { expect, it } from 'vitest';
import type { VisitVoucherPayments } from '../src/api';
import { hasNewVoucherPayment } from '../src/vouchers';

const payment: VisitVoucherPayments['payments'][number] = {
  id: 'new-use',
  voucherId: 'voucher',
  amountGrosze: 1001,
  code: 'ABCD1234',
  date: '2026-12-01',
  time: '12:00',
  byName: null,
  undoneDate: null,
};

it.each([
  ['the recorded payment', {}, true],
  ['a payment already present before submitting', { id: 'existing-use' }, false],
  ['the same amount from a different voucher', { voucherId: 'other' }, false],
  ['a one-grosz difference', { amountGrosze: 1000 }, false],
  ['a reversed payment', { undoneDate: '2026-12-01' }, false],
] as const)('reconciles a lost response against %s', (_, changes, expected) => {
  expect(
    hasNewVoucherPayment(
      { totalGrosze: 1001, payments: [{ ...payment, ...changes }] },
      { voucherId: 'voucher', amountGrosze: 1001, priorUseIds: new Set(['existing-use']) },
    ),
  ).toBe(expected);
});
