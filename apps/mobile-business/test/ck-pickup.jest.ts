import { expect, it } from '@jest/globals';
import { findPickup, matchPickup, scannedPickupCode } from '../src/pickupCode';

const order = { id: 'ab12cd34-0000', pickupAt: '2027-01-12', status: 'new' } as const;

it('accepts formatted clipboard input but only raw pickup QR payloads', () => {
  expect(matchPickup([order], '  # aB 12\u00a0CD 34  ')).toBe(order);
  expect(scannedPickupCode('ab12cD34')).toBe('AB12CD34');
  for (const data of ['https://example.org/ab12cd34', 'ab12#cd34', 'ab12cd34-0000', 'ab12cd345']) {
    expect(scannedPickupCode(data)).toBeUndefined();
    expect(matchPickup([order], data)).toBeUndefined();
  }
  expect(scannedPickupCode('#ab12 cd34')).toBeUndefined();
});

it.each(['delivered', 'cancelled'] as const)(
  'reports %s without allowing a handover or guessing a colliding code',
  (status) => {
    const closed = { ...order, id: 'ab12cd34-1111', status };
    expect(findPickup([closed], 'ab12cd34')).toBe(closed);
    expect(matchPickup([closed], 'ab12cd34')).toBeUndefined();
    expect(matchPickup([closed, order], 'ab12cd34')).toBeUndefined();
  },
);
