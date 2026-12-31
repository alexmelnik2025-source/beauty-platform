import { expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { invalidShippingFields, shippingResponseFields } from '../src/shippingFields';

const form = {
  name: 'Anna',
  phone: '600 100 200',
  email: 'anna@example.com',
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  code: '000123',
};

it('reports blank fields in order even when extra delivery details are filled in', () => {
  const blank = {
    name: ' ',
    phone: '   ',
    email: '\t',
    street: '\n',
    postalCode: ' ',
    city: '\u00a0',
    code: '      ',
    address: 'Polna 2',
    zip: '00-001',
  };
  const required = ['name', 'phone', 'email', 'street', 'postalCode', 'city'];
  expect(invalidShippingFields(blank, false)).toEqual(required);
  expect(invalidShippingFields(blank, true)).toEqual([...required, 'code']);
  expect(invalidShippingFields({ ...blank, ...form }, true)).toEqual([]);
});

it.each([' 00-001 ', '12-345', '99-999'])('accepts Polish postal code %j', (postalCode) => {
  expect(invalidShippingFields({ ...form, postalCode }, true)).toEqual([]);
});

it.each(['00001', '00 001', '0-0001', '00-01', '00-0001', '00-0 01', 'PL-00-001', '00-00A'])(
  'rejects malformed Polish postal code %j',
  (postalCode) => {
    expect(invalidShippingFields({ ...form, postalCode }, true)).toEqual(['postalCode']);
  },
);

it.each([' 600  100 200 ', '+48 600\u00a0100\u202f200', '00 48 600 100 200'])(
  'accepts spaces in phone number %j',
  (phone) => {
    expect(invalidShippingFields({ ...form, phone }, true)).toEqual([]);
  },
);

it.each(['+48     ', ' +48 12 34 ', '600 10x 200', '+48 600 100 200 123 45'])(
  'rejects invalid phone number %j after removing spaces',
  (phone) => {
    expect(invalidShippingFields({ ...form, phone }, false)).toEqual(['phone']);
  },
);

it('ignores extra, nested and locked fields and reports a repeated error once', () => {
  const error = new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
    { path: 'country' },
    { path: 'address.postalCode' },
    { path: 'email' },
    { path: 'phone' },
    { path: 'phone' },
  ]);
  expect(shippingResponseFields(error, ['phone', 'postalCode'])).toEqual(['phone']);
});
