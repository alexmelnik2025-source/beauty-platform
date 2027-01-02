import { expect, it } from 'vitest';
import { paymentNoticeAmount } from '../src/paymentNotice';

const amount = { path: 'amountGrosze', message: '750' };
const currency = { path: 'currency', message: 'PLN' };

it.each([
  [amount, currency],
  [currency, amount],
])('never substitutes an unknown status for an incomplete $path field', (missing, present) => {
  expect(
    paymentNoticeAmount([
      present,
      { path: missing.path },
      { path: 'status', message: missing.message },
    ]),
  ).toBeNull();
});

it('ignores conflicting unknown statuses even when they resemble currency codes', () => {
  expect(
    paymentNoticeAmount([
      { path: 'status', message: 'NEW' },
      amount,
      { path: 'status', message: 'HLD' },
      currency,
    ]),
  ).toEqual({ value: 750, currency: 'PLN' });
});
