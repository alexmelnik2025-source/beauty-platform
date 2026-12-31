import { expect, it } from 'vitest';
import { invalidShippingFields, type ShippingForm } from '../src/shippingFields';

const form: ShippingForm = {
  name: 'Łukasz Nowak',
  phone: '+48 600 100 200',
  email: 'lukasz@example.com',
  street: 'Żurawia 12/4',
  postalCode: '00-000',
  city: 'Łódź',
  code: '012345',
};

function errors(changes: Partial<ShippingForm>) {
  return invalidShippingFields({ ...form, ...changes }, true);
}

it.each(['', ' \t\n '])('rejects empty or blank shipping values (%j)', (value) => {
  const blank = {
    name: value,
    phone: value,
    email: value,
    street: value,
    postalCode: value,
    city: value,
    code: value,
  };
  const required = ['name', 'phone', 'email', 'street', 'postalCode', 'city'];
  expect(invalidShippingFields(blank, false)).toEqual(required);
  expect(invalidShippingFields(blank, true)).toEqual([...required, 'code']);
});

it.each([
  { field: 'name', limit: 100 },
  { field: 'street', limit: 200 },
  { field: 'city', limit: 100 },
])('checks the $field limit after trimming', ({ field, limit }) => {
  const value = 'Ł'.repeat(limit);
  expect(errors({ [field]: `  ${value}  ` })).toEqual([]);
  expect(errors({ [field]: `${value}a` })).toEqual([field]);
});

it('allows 254 email characters after trimming and rejects 255', () => {
  const label = 'a'.repeat(63);
  const domain = `${label}.${label}.${'b'.repeat(59)}.pl`;
  const email = `${label}@${domain}`;
  expect(email).toHaveLength(254);
  expect(errors({ email: ` ${email} ` })).toEqual([]);
  expect(errors({ email: `x${email}` })).toEqual(['email']);
});

it('trims the Polish postal code but keeps its leading zeros and separator', () => {
  expect(errors({ postalCode: ' 00-000\t' })).toEqual([]);
  for (const postalCode of ['0-000', '000-00', '00-0000', '00 000', '00- 000', '00-00O']) {
    expect(errors({ postalCode })).toEqual(['postalCode']);
  }
});

it('flags only the foreign postcode for an international recipient', () => {
  const address = {
    street: 'Baker Street 12',
    city: 'London',
    phone: '0044 (0)20 7946 0123',
    postalCode: 'NW1 6XE',
  };
  expect(errors(address)).toEqual(['postalCode']);
});

it('counts phone digits after removing separators and converting the international prefix', () => {
  for (const phone of ['+1 234-567', '0049 123 456 789 0123']) {
    expect(errors({ phone })).toEqual([]);
  }
  for (const phone of ['+1 234-56', '0049 123 456 789 01234', '+048 600 100 200']) {
    expect(errors({ phone })).toEqual(['phone']);
  }
});

it('requires exactly six digits without spaces only at confirmation', () => {
  for (const code of ['12345', '1234567', ' 012345 ', '012 45', '01234a']) {
    expect(invalidShippingFields({ ...form, code }, false)).toEqual([]);
    expect(errors({ code })).toEqual(['code']);
  }
});
