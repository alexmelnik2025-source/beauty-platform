import { expect, it } from 'vitest';
import type { CustomerDetail, CustomerExport } from '../src/api';
import { contactsChange, contactsForm, newCustomerBody } from '../src/clientContacts';
import { exportText } from '../src/clientPrivacy';

const contacts = { name: 'Anna', email: 'anna@example.org', locale: 'pl' } as const;

it('keeps a hidden phone blank and refuses to submit the email alone', () => {
  const card = { ...contacts, phone: null, marketingConsent: null } as CustomerDetail;
  const form = contactsForm(card);
  expect(form).toStrictEqual({ ...contacts, phone: '' });
  expect(contactsChange(card, { ...form, locale: 'uk' }, '48')).toEqual({
    ok: false,
    problem: 'phone',
  });
});

it.each([true, false, null])(
  'keeps marketing consent (%s) out of contact writes',
  (marketingConsent) => {
    const fields = { ...contacts, phone: '+48600100200' };
    const card = { ...fields, marketingConsent } as CustomerDetail;
    const form = contactsForm(card);
    expect(form).toStrictEqual(fields);
    expect(newCustomerBody(form, '48')).toStrictEqual({ ok: true, body: fields });
    expect(contactsChange(card, { ...form, email: '' }, '48')).toStrictEqual({
      ok: true,
      change: { email: null },
    });
  },
);

it('preserves both the grant and withdrawal of the same consent in the owner export', () => {
  const consents = [
    { type: 'marketing', version: '1', granted: true, at: '2026-01-01T10:00:00Z' },
    { type: 'marketing', version: '2', granted: false, at: '2026-02-01T10:00:00Z' },
  ];
  const data: CustomerExport = {
    exportedAt: '2026-03-01T10:00:00Z',
    salon: { name: 'Studio' },
    client: {
      id: 'a',
      name: contacts.name,
      phone: '+48600100200',
      email: null,
      language: contacts.locale,
      note: null,
      tags: [],
      birthday: null,
      createdAt: '2026-01-01T09:00:00Z',
    },
    consents: structuredClone(consents),
    visits: [],
    loyalty: [],
    vouchers: [],
    voucherOrders: [],
    orders: [],
  };
  expect(JSON.parse(exportText(data)).consents).toStrictEqual(consents);
});
