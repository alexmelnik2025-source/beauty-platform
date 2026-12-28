import { expect, it } from 'vitest';
import { ApiError, type CustomerDetail, type CustomerList } from '../src/api';
import { contactsChange, contactsForm, existingClient } from '../src/clientContacts';
import { eraseErrorText } from '../src/clientPrivacy';
import { appendClients, clientInitials } from '../src/clients';
import { DICTIONARIES } from '../src/i18n';

const row: CustomerList[number] = {
  id: 'a',
  name: 'Ada',
  phone: '+48600100200',
  email: 'ada@example.org',
  birthday: '03-01',
  note: 'VIP',
  tags: ['VIP'],
  locale: 'pl',
  anonymizedAt: null,
  version: 3,
  createdAt: '',
};

it('renders no initials for a missing name just as for a blank name', () => {
  for (const name of ['', '  ', null, undefined]) {
    expect(clientInitials(name)).toBe('');
  }
});

it('lets validation handle a missing name in an incomplete card', () => {
  const card = { phone: row.phone, locale: 'pl' } as CustomerDetail;
  expect(contactsChange(card, contactsForm(card), '48')).toEqual({ ok: false, problem: 'name' });
});

it('does not request deletion of an omitted email when changing language', () => {
  const card = { name: row.name, phone: row.phone, locale: 'pl' } as CustomerDetail;
  expect(
    contactsChange(card, { ...contactsForm(card), phone: '600 100 200', locale: 'uk' }, '48'),
  ).toEqual({
    ok: true,
    change: { locale: 'uk' },
  });
});

it('keeps the duplicate phone warning without offering a blank card id', () => {
  const error = new ApiError(409, 'exists', 'CUSTOMER_PHONE_EXISTS', [
    { path: 'customerId', message: '  ' },
  ]);
  expect(existingClient(error)).toEqual({ field: 'phone', id: null });
});

it('honours contact and note restrictions independently at the same card version', () => {
  const other = { ...row, id: 'b' };
  const hidden = { ...row, phone: null, email: null, birthday: null };
  const list = appendClients([row, other], [hidden]);
  expect(list).toEqual([hidden, other]);
  expect(list[1]).toBe(other);
  const privateRow = { ...hidden, note: null, tags: null };
  expect(appendClients(list, [privateRow, row])).toEqual([privateRow, other]);
});

it.each([' ', '0', '-1', 'unknown'])(
  'omits an invalid upcoming count %j from the erasure warning',
  (message) => {
    const error = new ApiError(409, 'blocked', 'CUSTOMER_HAS_UPCOMING_VISITS', [
      { path: 'upcoming', message },
    ]);
    for (const t of Object.values(DICTIONARIES)) {
      expect(eraseErrorText(error, t)).toBe(t.clientPrivacy.upcoming);
    }
  },
);
