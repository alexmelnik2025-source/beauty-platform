import { expect, it } from '@jest/globals';
import { matchPickup } from '../src/pickupCode';
const ready = { id: 'd50a9402-0000', status: 'accepted', pickupAt: '2027-01-02' } as const;
it('opens a unique active pickup by typed or scanned code only', () => {
  expect(matchPickup([ready], 'D50A 9402')).toBe(ready);
  expect(matchPickup([ready], 'd50a9402')).toBe(ready);
  expect(matchPickup([ready], 'D50A')).toBeUndefined();
  expect(matchPickup([ready, { ...ready, id: 'd50a9402-1111' }], 'D50A9402')).toBeUndefined();
  expect(
    matchPickup(
      [
        { ...ready, status: 'delivered' },
        { ...ready, status: 'cancelled' },
        { ...ready, pickupAt: undefined },
      ],
      'D50A9402',
    ),
  ).toBeUndefined();
});
