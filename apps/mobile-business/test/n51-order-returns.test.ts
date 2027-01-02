import { describe, expect, it } from 'vitest';
import { firstRefundDay, refundAmounts, returnOpen, returnRows } from '../../shared/orderReturns';

type Status = Parameters<typeof returnOpen>[1]['status'];
const claim = (id: string, status: Status, submittedAt = '', quantity = 1, refund = 0) => ({
  id,
  kind: 'withdrawal',
  status,
  submittedAt,
  refundGrosze: refund || null,
  items: [{ orderItemId: 'a', quantity }],
});
const order = (returns: ReturnType<typeof claim>[], status = 'delivered') => ({
  status,
  shippingGrosze: 1500,
  withdrawalThrough: '2027-01-12',
  items: [{ orderItemId: 'a', quantity: 3, unitPriceGrosze: 1000 }],
  returns,
});

describe('the money that goes back', () => {
  it('offers delivery only when the whole order comes back', () => {
    const part = claim('1', 'received', '', 2);
    expect(refundAmounts(order([part]), part)).toEqual({ most: 3500, offered: 2000 });
    const whole = claim('1', 'received', '', 3);
    expect(refundAmounts(order([whole]), whole)).toEqual({ most: 4500, offered: 4500 });
  });

  it('never pays delivery twice nor more than the order', () => {
    const first = claim('1', 'refunded', '', 2, 3500);
    const second = claim('2', 'received', '', 1);
    expect(refundAmounts(order([first, second]), second)).toEqual({ most: 1000, offered: 1000 });
  });

  it('starts from the day of the delivery', () => {
    expect(firstRefundDay({ withdrawalThrough: '2027-01-12' })).toBe('2026-12-29');
    expect(firstRefundDay({ withdrawalThrough: null })).toBeNull();
  });
});

it('keeps the oldest open request first and ends a refused parcel without money', () => {
  const orders = [
    order([claim('late', 'submitted', '2027-01-02'), claim('done', 'refunded', '2027-01-01')]),
    order([claim('early', 'received', '2027-01-01')]),
    order([claim('unpaid', 'received', '2027-01-03')], 'shipped'),
  ];
  expect(returnRows(orders, true).map((row) => row.claim.id)).toEqual(['early', 'late']);
  expect(returnRows(orders, false).map((row) => row.claim.id)).toEqual(['unpaid', 'done']);
});
