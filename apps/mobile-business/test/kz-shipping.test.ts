import { expect, it } from 'vitest';
import { shippingAmountErrors } from '../src/shipping';

it('marks both invalid amounts and distinguishes an optional threshold from a required price', () => {
  expect(shippingAmountErrors('-1', '100000,01', 'invalid')).toEqual({
    shippingPriceGrosze: 'invalid',
    freeShippingFromGrosze: 'invalid',
  });
  expect(shippingAmountErrors(' ', ' ', 'invalid')).toEqual({
    shippingPriceGrosze: 'invalid',
    freeShippingFromGrosze: undefined,
  });
  expect(shippingAmountErrors('0', '12,50', 'invalid')).toEqual({
    shippingPriceGrosze: undefined,
    freeShippingFromGrosze: undefined,
  });
});
