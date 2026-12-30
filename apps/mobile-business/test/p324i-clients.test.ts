import { expect, it } from 'vitest';
import { ApiError, type CustomerDetail, type CustomerList } from '../src/api';
import {
  contactsChange,
  contactsForm,
  existingClient,
  newCustomerBody,
} from '../src/clientContacts';
import { appendClients, clientInitials, clientSearchText } from '../src/clients';

const row: CustomerList[number] = {
  id: 'a',
  name: 'Anna Nowak',
  phone: '+48600100200',
  email: 'anna@example.org',
  locale: 'pl',
  birthday: null,
  tags: [],
  note: null,
  anonymizedAt: null,
  version: 2,
  createdAt: '',
};
const form = contactsForm(row as CustomerDetail);

it.each(['', ' \t ', 'A', 'Ł'.repeat(101)])(
  'rejects invalid name %j on create and edit',
  (name) => {
    const draft = { ...form, name };
    const problem = { ok: false, problem: 'name' };
    expect(newCustomerBody(draft, '48')).toEqual(problem);
    expect(contactsChange(row as CustomerDetail, draft, '48')).toEqual(problem);
  },
);

it('keeps all 100 characters and uses the first and last initials', () => {
  const name = 'ł' + 'a'.repeat(97) + ' ї';
  expect(clientInitials(name)).toBe('ŁЇ');
  expect(newCustomerBody({ ...form, name: '  ' + name }, '48')).toEqual({
    ok: true,
    body: { ...form, name },
  });
});

it.each([
  ['380', '050 123 45 67', '+380501234567'],
  ['39', '06 1234 5678', '+390612345678'],
  ['48', '0044 (20) 7946–0958', '+442079460958'],
  ['49', '+48 600‑100‑200', '+48600100200'],
])('normalizes %s salon input %s without resending the same number', (dial, phone, expected) => {
  expect(newCustomerBody({ ...form, phone }, dial)).toEqual({
    ok: true,
    body: { ...form, phone: expected },
  });
  const card = { ...row, phone: expected } as CustomerDetail;
  expect(contactsChange(card, { ...form, phone }, dial)).toEqual({ ok: true, change: null });
  expect(clientSearchText(phone)).toBe(
    phone.startsWith('00') ? '00' + expected.slice(1) : phone.replace(/[^+0-9]/g, ''),
  );
});

it('recovers a versioned card after an incomplete page and keeps namesakes separate', () => {
  const partial = { id: row.id, name: '' } as CustomerList[number];
  const other = { ...row, id: 'b' };
  expect(appendClients([partial, other], [row, { ...row, version: 1 }])).toEqual([row, other]);
});

it('does not retain exposed contacts when a repeated card lacks a version and contacts', () => {
  const partial = { id: row.id, name: row.name, tags: [] } as unknown as CustomerList[number];
  expect(appendClients([row], [partial, row])).toEqual([{ ...row, phone: null, email: null }]);
});

it.each(['name', 'phone', 'email'])('keeps a malformed %s out of text inputs', (field) => {
  const card = { ...row, [field]: 42 } as CustomerDetail;
  expect(contactsForm(card)).toEqual({ ...form, [field]: '' });
});

it('distinguishes a duplicate email without a card link from a duplicate phone with one', () => {
  expect(existingClient(new ApiError(409, 'exists', 'CUSTOMER_EMAIL_EXISTS'))).toEqual({
    field: 'email',
    id: null,
  });
  expect(
    existingClient(
      new ApiError(409, 'exists', 'CUSTOMER_PHONE_EXISTS', [
        { path: 'customerId', message: ' b ' },
      ]),
    ),
  ).toEqual({ field: 'phone', id: 'b' });
  expect(existingClient(new ApiError(409, 'conflict', 'VERSION_CONFLICT'))).toBeNull();
});

it('does not send an email deletion for an unreadable email', () => {
  const card = { ...row, email: 42 } as unknown as CustomerDetail;
  expect(contactsChange(card, { ...form, email: '', locale: 'uk' }, '48')).toEqual({
    ok: true,
    change: { locale: 'uk' },
  });
});

it('allows replacing an unreadable phone and renders no initials for a non-string name', () => {
  const card = { ...row, phone: 42, name: 42 } as unknown as CustomerDetail;
  expect(contactsChange(card, form, '48')).toEqual({
    ok: true,
    change: { name: form.name, phone: form.phone },
  });
  expect(clientInitials(card.name)).toBe('');
});
