import { expect, it } from '@jest/globals';
import { pickupQuantity } from '../src/screens/pickupQuantity';

it('counts pieces awaiting pickup across products', () => {
  expect(
    pickupQuantity([
      { productId: 'wax', quantity: 2 },
      { productId: 'gel', quantity: 3 },
    ]),
  ).toBe(5);
  expect(pickupQuantity([])).toBe(0);
  expect(pickupQuantity(undefined)).toBe(0);
});
