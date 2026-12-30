import { expect, it } from 'vitest';
import { ApiError, type ShippingOrder } from '../src/api';
import { canTake, timesForClient, type WaitingClient } from '../src/myWaitlist';
import { shippingAmountErrors, shippingDone, shippingErrorPath } from '../src/shipping';

const unrestricted = { windowFrom: null, windowTo: null };
const fullDay = { windowFrom: '00:00', windowTo: '24:00' };

it.each([unrestricted, fullDay])('skips empty and malformed starts in %o', (window) => {
  const valid = { time: '00:00', start: 'first' };
  const slots = [{ time: '' }, { time: '09:60' }, valid, { time: '10:00junk' }];
  expect(timesForClient([], window, 30)).toEqual([]);
  expect(timesForClient(slots, window, 30)).toEqual([valid]);
});

it('allows a visit ending exactly at midnight within the requested hours', () => {
  const slots = [{ time: '23:30' }, { time: '23:31' }];
  expect(timesForClient(slots, fullDay, 30)).toEqual([slots[0]]);
});

it.each(['', 'unknown'])('does not offer a booking or close an order for status "%s"', (status) => {
  expect(canTake({ status: status as WaitingClient['status'], needsPhone: false })).toBe(false);
  expect(shippingDone({ status: status as ShippingOrder['status'] })).toBe(false);
});

it('requires a price but allows an empty free shipping threshold', () => {
  expect(shippingAmountErrors(' ', ' ', 'invalid')).toEqual({
    shippingPriceGrosze: 'invalid',
    freeShippingFromGrosze: undefined,
  });
  expect(shippingAmountErrors('0', '1,234', 'invalid')).toEqual({
    shippingPriceGrosze: undefined,
    freeShippingFromGrosze: 'invalid',
  });
});

it.each(['street', 'postalCode', 'city', 'country'])(
  'preserves the missing address field %s',
  (path) => {
    const details = [{ path, message: 'Required' }];
    expect(shippingErrorPath(new ApiError(400, 'Invalid', 'VALIDATION_ERROR', details))).toBe(path);
    expect(shippingErrorPath(new ApiError(409, 'Conflict', undefined, details))).toBeUndefined();
  },
);

it('does not invent a field for errors without details', () => {
  expect(shippingErrorPath(new ApiError(400, 'Invalid'))).toBeUndefined();
  expect(shippingErrorPath(null)).toBeUndefined();
});
