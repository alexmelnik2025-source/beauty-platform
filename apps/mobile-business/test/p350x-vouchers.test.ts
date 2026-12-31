import { expect, it } from 'vitest';
import type { GiftVoucher, GiftVoucherList } from '../src/api';
import { markCancelled, newestSale, saleListed } from '../src/vouchers';

const active: GiftVoucher = {
  id: 'large',
  code: 'ABCD1234',
  amountGrosze: 10_000_000,
  balanceGrosze: 9_999_999,
  validUntil: '2027-01-31',
  recipient: null,
  note: null,
  status: 'active',
  soldDate: '2026-12-31',
  soldByName: null,
  paymentMethod: null,
  cancelledAt: null,
};
const cancelled: GiftVoucher = {
  ...active,
  status: 'cancelled',
  balanceGrosze: 0,
  cancelledAt: '2027-01-01T12:00:00Z',
};

it('deducts the outstanding balance only once when a cancellation response repeats', () => {
  const other = { ...active, id: 'other', code: 'EFGH5678', balanceGrosze: 1 };
  const list: GiftVoucherList = {
    vouchers: [other, active],
    activeBalanceGrosze: 10_000_000,
    expiringSoon: { until: '2027-01-31', count: 2, balanceGrosze: 10_000_000 },
  };
  const updated = markCancelled(list, cancelled);
  expect(updated).toEqual({
    vouchers: [other, cancelled],
    activeBalanceGrosze: 1,
    expiringSoon: { until: '2027-01-31', count: 1, balanceGrosze: 1 },
  });
  expect(markCancelled(updated, cancelled)).toEqual(updated);
  expect(list.vouchers[1]?.status).toBe('active');
});

it('keeps stale totals non-negative when the balance exceeds both face value and totals', () => {
  const list = {
    vouchers: [{ ...active, amountGrosze: 100 }],
    activeBalanceGrosze: 101,
    expiringSoon: { until: '2027-01-31', count: 0, balanceGrosze: 0 },
  };
  expect(markCancelled(list, { ...cancelled, amountGrosze: 100 })).toMatchObject({
    activeBalanceGrosze: 0,
    expiringSoon: { count: 0, balanceGrosze: 0 },
  });
});

it('does not confirm a retry from an older match behind an incomplete newest sale', () => {
  const list = { vouchers: [{ id: 'unknown' }, active] } as GiftVoucherList;
  expect(newestSale(list, active.amountGrosze)).toBeUndefined();
  expect(
    saleListed(list, {
      request: 'sale',
      key: 'retry',
      amountGrosze: active.amountGrosze,
      priorSale: 'prior',
    }),
  ).toBe(false);
});
