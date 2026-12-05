import { expect, it } from 'vitest';
import { ApiError } from '../src/api';
import {
  invalidShippingFields,
  shippingFields,
  shippingResponseFields,
} from '../src/shippingFields';

const form = {
  name: 'Anna',
  phone: '600 100 200',
  email: 'anna@example.com',
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  code: '',
};

it('validates contact and address fields in reading order before requesting a code', () => {
  expect(
    invalidShippingFields(
      { ...form, phone: 'abc', email: 'anna@', street: ' ', postalCode: '00001', city: '' },
      false,
    ),
  ).toEqual(['phone', 'email', 'street', 'postalCode', 'city']);
  expect(invalidShippingFields(form, false)).toEqual([]);
  expect(invalidShippingFields(form, true)).toEqual(['code']);
  expect(invalidShippingFields({ ...form, code: '000001' }, true)).toEqual([]);
});

it('orders server errors by editable field and ignores unrelated paths', () => {
  const err = new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
    { path: 'postalCode' },
    { path: 'email' },
    { path: 'street' },
    { path: 'items' },
  ]);
  expect(
    shippingResponseFields(
      err,
      shippingFields.filter((field) => field !== 'email'),
    ),
  ).toEqual(['street', 'postalCode']);
});
