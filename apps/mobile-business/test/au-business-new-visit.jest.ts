import { expect, test } from '@jest/globals';
import { ApiError } from '../src/api';
import { errorText } from '../src/errors';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { newClientErrorField } from '../src/newVisit';

test.each(LOCALES)('new client errors identify the input and use the %s dictionary', (locale) => {
  const t = DICTIONARIES[locale];
  for (const [code, path, field, message] of [
    ['CUSTOMER_EMAIL_EXISTS', '', 'email', t.clientCard.emailExists],
    ['CUSTOMER_PHONE_EXISTS', '', 'phone', t.clientCard.phoneExists],
    ['VALIDATION_ERROR', 'customer.name', 'name', t.newVisit.badName],
    ['VALIDATION_ERROR', 'customer.email', 'email', t.newVisit.badEmail],
    ['VALIDATION_ERROR', 'customer.phone', 'phone', t.newVisit.badPhone],
  ] as const) {
    const error = new ApiError(400, 'Bad request', code, [{ path, message: 'Invalid' }]);
    expect(newClientErrorField(error)).toBe(field);
    expect(errorText(error, t)).toBe(message);
    expect(message).toMatch(/\s/);
  }
});

test('slot, network and unrelated validation errors stay out of client inputs', () => {
  for (const error of [
    new Error('Network'),
    new ApiError(409, 'Conflict', 'SLOT_TAKEN'),
    new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [{ path: 'start', message: 'Invalid' }]),
  ]) {
    expect(newClientErrorField(error)).toBeNull();
  }
});
