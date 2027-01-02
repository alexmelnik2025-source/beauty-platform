import { expect, it } from 'vitest';
import { pricePer100 } from '../src/shop/unit-price';

it.each([
  ['35 g', 3000, 8571, 'g'],
  ['113g', 6900, 6106, 'g'],
  [' 12,5 mL ', 399, 3192, 'ml'],
  ['0.25 L', 1234, 494, 'ml'],
  ['0,5 kg', 700, 140, 'g'],
  ['8 ml', 1, 13, 'ml'],
  ['100 ml', 0, 0, 'ml'],
] as const)('computes a single rounded price for %s', (text, price, priceGrosze, unit) => {
  expect(pricePer100(price, text)).toEqual({ priceGrosze, unit });
});

it.each([
  '',
  '0 ml',
  '-10 g',
  '50',
  '2 × 30 ml',
  '10 oz',
  '50 ml / 40 g',
  '1e3 ml',
  '0.00000000000000001 kg',
])('omits the price for unknown, ambiguous or unsafe content %s', (text) =>
  expect(pricePer100(500, text)).toBeUndefined(),
);
