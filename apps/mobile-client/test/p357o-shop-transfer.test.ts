import { expect, it } from 'vitest';
import type { VisitProducts } from '../src/api';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';

it('does not let unknown or incomplete duplicates claim a reservation before a usable row', () => {
  const reserved: VisitProducts['reservations'][number] = {
    name: 'Wax',
    unitPriceGrosze: 1250,
    totalGrosze: 2500,
    photoId: null,
    createdAt: '2026-12-31T12:00:00Z',
    id: 'one',
    productId: 'wax',
    status: 'reserved',
    quantity: 2,
  };
  const partial = [
    { ...reserved, status: 'pending', productId: 'oil' },
    { ...reserved, quantity: undefined },
  ] as unknown as VisitProducts['reservations'];
  expect(productIdsForBooking(partial)).toEqual([]);

  const updated = [...partial, reserved, { ...reserved, productId: 'gel' }];
  expect(moveRows(updated)).toEqual([reserved]);
  expect(productIdsForBooking(updated)).toEqual(['wax', 'wax']);
});
