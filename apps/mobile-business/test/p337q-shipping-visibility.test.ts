import { describe, expect, it } from 'vitest';
import { ApiError, type ShippingOrder } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { productVisibilityLabel } from '../src/screens/productVisibilityLabel';
import {
  shippingAmount,
  shippingAmountErrors,
  shippingDone,
  shippingErrorPath,
} from '../src/shipping';

describe('shipping amounts in grosze', () => {
  it.each([',', '.'])('accepts %s without rounding or stripping internal spaces', (separator) => {
    const amount = (value: string) => shippingAmount(value.replace('.', separator));
    expect(amount('\u00a000.09\t')).toBe(9);
    expect(amount(' 12.5 ')).toBe(1250);
    expect(amount('99999.99')).toBe(9999999);
    expect(amount('100000.00')).toBe(10000000);
    for (const value of ['100000.01', '0.001', '1.000', '1 2.50', '1. 50', '1.2.3', '1.'])
      expect(amount(value)).toBeNull();
  });

  it('clears only the corrected field and allows a blank threshold on retry', () => {
    expect(shippingAmountErrors(' ', '100000,01', 'invalid')).toEqual({
      shippingPriceGrosze: 'invalid',
      freeShippingFromGrosze: 'invalid',
    });
    expect(shippingAmountErrors('0.00', '100000,01', 'invalid')).toEqual({
      shippingPriceGrosze: undefined,
      freeShippingFromGrosze: 'invalid',
    });
    expect(shippingAmountErrors('0.00', '\u00a0', 'invalid')).toEqual({
      shippingPriceGrosze: undefined,
      freeShippingFromGrosze: undefined,
    });
  });
});

it('only treats delivered and cancelled orders as complete', () => {
  const done = {
    new: false,
    accepted: false,
    shipped: false,
    delivered: true,
    cancelled: true,
  } satisfies Record<ShippingOrder['status'], boolean>;
  for (const [status, expected] of Object.entries(done))
    expect(shippingDone({ status: status as ShippingOrder['status'] })).toBe(expected);
  for (const reply of [{}, { status: null }])
    expect(shippingDone(reply as unknown as ShippingOrder)).toBe(false);
  expect(shippingDone(null)).toBe(false);
});

it('does not reuse a field after a 400 without details', () => {
  const details = [{ path: 'carrier', message: 'Required' }];
  const error = new ApiError(400, 'Invalid', undefined, details);
  expect(shippingErrorPath(error)).toBe('carrier');
  expect(shippingErrorPath(new ApiError(400, 'Invalid'))).toBeUndefined();
  expect(shippingErrorPath(new ApiError(400, 'Invalid', undefined, []))).toBeUndefined();
  expect(shippingErrorPath(new ApiError(500, 'Failed', undefined, details))).toBeUndefined();
});

describe.each(LOCALES)('product visibility in %s', (locale) => {
  const labels = DICTIONARIES[locale].products;
  const listed = { active: true, inSalonShop: true, inMarketplace: true };
  it('requires explicit confirmation for each publication flag', () => {
    for (const flag of [false, null, undefined, 'false']) {
      const label = (key: keyof typeof listed) =>
        productVisibilityLabel({ ...listed, [key]: flag }, labels);
      expect(label('active')).toBe(labels.hidden);
      expect(label('inSalonShop')).toBe(labels.hidden);
      expect(label('inMarketplace')).toBe(labels.onSalonPage);
    }
    expect(productVisibilityLabel(listed, labels)).toBe(labels.inShop);
  });

  it('does not advertise a missing product', () => {
    expect(productVisibilityLabel(null, labels)).toBe(labels.hidden);
  });
});
