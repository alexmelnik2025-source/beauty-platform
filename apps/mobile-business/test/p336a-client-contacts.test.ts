import { expect, it } from 'vitest';
import { ApiError, type CustomerDetail } from '../src/api';
import { contactsChange, contactsForm, newCustomerBody } from '../src/clientContacts';
import { eraseErrorText } from '../src/clientPrivacy';
import { DICTIONARIES } from '../src/i18n';

it.each(['', '   ', '+0123456789', '++48600100200', '+1234567890123456'])(
  'rejects %j on create and edit even with an email',
  (phone) => {
    const client = { name: 'Anna', locale: 'pl' } as CustomerDetail;
    const initial = contactsForm(client);
    expect(initial).toMatchObject({ phone: '', email: '' });
    const form = { ...initial, phone, email: 'anna@example.org' };
    const error = { ok: false, problem: 'phone' };
    expect(newCustomerBody(form, '48')).toEqual(error);
    expect(contactsChange(client, form, '48')).toEqual(error);
  },
);

it('does not expose server details when erasure is forbidden or the visit count is incomplete', () => {
  const t = DICTIONARIES.pl;
  const details = [{ path: 'upcoming', message: '2 anna@example.org' }];
  const code = 'CUSTOMER_HAS_UPCOMING_VISITS';
  expect(eraseErrorText(new ApiError(403, 'private', code, details), t)).toBe(
    t.clientPrivacy.ownerOnly,
  );
  expect(eraseErrorText(new ApiError(409, 'private', code, details), t)).toBe(
    t.clientPrivacy.upcoming,
  );
});
