import { expect, it } from 'vitest';
import { checkContact } from '../src/booking';

const form = {
  name: 'Anna Nowak',
  phone: '600 100 200',
  email: 'anna@example.com',
  acceptTerms: true,
  marketingConsent: false,
};

it.each([
  ['name', 'a'.repeat(101)],
  ['email', 'a'.repeat(244) + '@example.pl'],
  ['phone', '+0 123 456 789'],
])('returns the offending %s before sending the form', (field, value) => {
  expect(checkContact({ ...form, [field]: value })).toEqual({ ok: false, problem: field });
});

it('accepts the maximum name and email lengths', () => {
  const domain = Array(3).fill('b'.repeat(62)).join('.');
  const email = 'a'.repeat(62) + '@' + domain + '.pl';
  expect(email).toHaveLength(254);
  expect(checkContact({ ...form, name: 'a'.repeat(100), email }).ok).toBe(true);
});
