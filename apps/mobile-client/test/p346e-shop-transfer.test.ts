import { expect, it } from 'vitest';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';

it.each([undefined, null, []])(
  'creates no booking pieces for an empty reservation list (%j)',
  (input) => {
    const rows = moveRows(input as Parameters<typeof moveRows>[0]);
    expect(rows).toEqual([]);
    expect(productIdsForBooking(rows)).toEqual([]);
  },
);

it('leaves nothing to transfer when every reservation lacks a usable identifier', () => {
  const base = { status: 'reserved', quantity: 1 };
  const rows = moveRows([
    { ...base, productId: 'oil' },
    { ...base, id: 'one', productId: ' \t ' },
    { ...base, id: '', productId: 'wax' },
    { ...base, id: 'two' },
  ] as Parameters<typeof moveRows>[0]);
  expect(rows).toEqual([]);
  expect(productIdsForBooking(rows)).toEqual([]);
});
