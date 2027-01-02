import React, { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CustomerDetail } from '../src/api';
import { contactsChange, contactsForm, newCustomerBody } from '../src/clientContacts';
import { pl as t } from '../src/locales/pl';
import { ClientContactsFields } from '../src/screens/ClientContactsFields';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const card = {
  name: 'Anna',
  phone: '+48600100200',
  email: 'anna@example.org',
  locale: 'pl',
} as CustomerDetail;
const initial = contactsForm(card);
const whitespace = ' \t\u00a0 ';
const badEmail = 'an\u00a0na@example.org';

it.each([
  { phone: '', email: badEmail, problem: 'phone' },
  { phone: whitespace, email: badEmail, problem: 'phone' },
  { phone: '600 10x 200', email: '', problem: 'phone' },
  { phone: '+' + '7'.repeat(4096), email: '', problem: 'phone' },
  { phone: initial.phone, email: badEmail, problem: 'email' },
  { phone: initial.phone, email: 'a'.repeat(4096) + '@@example.org', problem: 'email' },
])(
  'reports the first invalid contact on create and edit ($problem, case %#)',
  ({ phone, email, problem }) => {
    const form = { ...initial, phone, email };
    const error = { ok: false, problem };
    expect(newCustomerBody(form, '48')).toEqual(error);
    expect(contactsChange(card, form, '48')).toEqual(error);
  },
);

it('omits a blank email on create but clears a saved address on edit', () => {
  const form = { ...initial, phone: ' 600\u00a0100 200 ', email: whitespace };
  expect(newCustomerBody(form, '48')).toStrictEqual({
    ok: true,
    body: { name: initial.name, phone: initial.phone, locale: initial.locale },
  });
  expect(contactsChange(card, form, '48')).toStrictEqual({ ok: true, change: { email: null } });
});

it('preserves a 254-character email after trimming on create and edit', () => {
  const domain = 'b'.repeat(62);
  const email = 'a'.repeat(61) + '@' + [domain, domain, domain, 'org'].join('.');
  expect(email).toHaveLength(254);
  const form = { ...initial, email: whitespace + email + whitespace };
  expect(newCustomerBody(form, '48')).toEqual({ ok: true, body: { ...initial, email } });
  expect(contactsChange(card, form, '48')).toEqual({ ok: true, change: { email } });
});

it('moves the only inline alert from phone to email and removes it after correction', () => {
  const k = t.clientCard;
  for (const [phone, email, field, message] of [
    ['', badEmail, k.phone, k.badPhone],
    [initial.phone, badEmail, k.email, k.badEmail],
    [initial.phone, '', null, null],
  ] as const) {
    const form = { ...initial, phone, email };
    const result = newCustomerBody(form, '48');
    const html = renderToStaticMarkup(
      createElement(ClientContactsFields, {
        t,
        form,
        problem: result.ok ? null : result.problem,
        timeZone: 'Europe/Warsaw',
        onChange: vi.fn(),
      }),
    );
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(3);
    expect(html.match(/role="alert"/g) ?? []).toHaveLength(field ? 1 : 0);
    for (const [label, limit] of [
      [k.phone, 100],
      [k.email, 254],
    ] as const) {
      const input = inputs.find((tag) => tag.includes(`aria-label="${label}"`));
      expect(input).toContain(`maxLength="${limit}"`);
      if (label === field) {
        expect(input).toContain('aria-invalid="true"');
        const id = input?.match(/aria-describedby="([^"]+)"/)?.[1];
        expect(id).toBeTruthy();
        expect(html).toContain(`id="${id}">! ${message}<`);
      } else {
        expect(input).not.toContain('aria-invalid="true"');
        expect(input).not.toContain('aria-describedby=');
      }
    }
  }
});
