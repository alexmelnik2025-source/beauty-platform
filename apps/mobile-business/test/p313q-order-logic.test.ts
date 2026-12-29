import { expect, it } from 'vitest';
import { isPickupCode, matchPickup, scannedPickupCode } from '../src/pickupCode';
import { pickupQuantity } from '../src/screens/pickupQuantity';

const order = { id: 'ff12ab34-0000', status: 'accepted', pickupAt: '2027-01-02' } as const;

it('does not expand a single ligature into two hex digits when matching a ticket', () => {
  expect(matchPickup([order], '# ff12 AB34')).toBe(order);
  expect(scannedPickupCode('ﬀ12ab34')).toBeUndefined();
  expect(matchPickup([order], 'ﬀ12ab34')).toBeUndefined();
  expect(isPickupCode('ﬀ12ab34')).toBe(false);
});

it('does not assume a unique ticket if another pickup has a non-string id', () => {
  const incomplete = JSON.parse('{"id":12345678,"pickupAt":"2027-01-02","status":"delivered"}');
  expect(matchPickup([order, incomplete], 'ff12ab34')).toBeUndefined();
});

it.each(['{"productId":"gel"}', 'null', '{"quantity":"3"}', '{"quantity":-1}', '{"quantity":0.5}'])(
  'counts the valid reservations around a malformed row %s',
  (row) => {
    const reserved = JSON.parse(
      `[{"productId":"wax","quantity":2},${row},{"productId":"oil","quantity":3}]`,
    );
    expect(pickupQuantity(reserved)).toBe(5);
  },
);

it('handles a non-list reservation response', () => {
  expect(pickupQuantity(JSON.parse('{}'))).toBe(0);
});
