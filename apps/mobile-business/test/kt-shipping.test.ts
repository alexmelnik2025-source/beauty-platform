import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { shippingAmount, shippingDone, shippingErrorPath } from '../src/shipping';

describe('courier orders', () => {
  it('converts localized prices to integer grosze within the API limit', () => {
    for (const [input, amount] of [
      [' 12,5 ', 1250],
      ['0.07', 7],
      ['0', 0],
      ['100000', 10000000],
    ] as const)
      expect(shippingAmount(input)).toBe(amount);
    for (const input of ['', '-1', '1,234', '1e3', '1.1.1', '100000.01'])
      expect(shippingAmount(input)).toBeNull();
  });
  it('keeps orders open until delivery or cancellation', () => {
    for (const status of ['new', 'accepted', 'shipped'] as const)
      expect(shippingDone({ status })).toBe(false);
    for (const status of ['delivered', 'cancelled'] as const)
      expect(shippingDone({ status })).toBe(true);
  });
  it('maps API validation errors to the field', () => {
    const details = [{ path: 'trackingNumber', message: 'Required' }];
    expect(shippingErrorPath(new ApiError(400, 'Invalid', 'VALIDATION_ERROR', details))).toBe(
      'trackingNumber',
    );
    expect(shippingErrorPath(new ApiError(409, 'Conflict'))).toBeUndefined();
  });
});
