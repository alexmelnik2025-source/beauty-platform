import { ApiError, type CustomerDetail, type Locale } from './api';
import { apiLocale, LOCALES } from './i18n';
import { checkNewClient, type ClientProblem } from './newVisit';
import { normalizePhone } from './phone';

/**
 * Task 332: "+ Dodaj klienta" in "Klienci"; task 333: "Zmień dane" in the client card — the name,
 * phone, email and the language of the client's messages (owners and managers). No React Native
 * here, so it is tested in Vitest (test/clientContacts.test.ts). The server checks everything again.
 */

/** Languages a client's messages can be in, as the card offers them. */
export const CLIENT_LANGUAGES = LOCALES.map(apiLocale);

export interface ContactsForm {
  name: string;
  phone: string;
  email: string;
  locale: CustomerDetail['locale'];
}

export interface NewCustomer {
  name: string;
  phone: string;
  email?: string;
  locale: CustomerDetail['locale'];
  allowDuplicatePhone?: boolean;
}

export interface ContactsChange {
  name?: string;
  phone?: string;
  email?: string | null;
  locale?: CustomerDetail['locale'];
}

export function emptyContacts(locale: Locale): ContactsForm {
  return { name: '', phone: '', email: '', locale: apiLocale(locale) };
}

export function contactsForm(client: CustomerDetail): ContactsForm {
  return {
    name: typeof client.name === 'string' ? client.name : '',
    phone: typeof client.phone === 'string' ? client.phone : '',
    email: typeof client.email === 'string' ? client.email : '',
    locale: client.locale,
  };
}

/** A new client ready to send, or the first thing to fix. */
export function newCustomerBody(
  form: ContactsForm,
  dial: string,
): { ok: true; body: NewCustomer } | { ok: false; problem: ClientProblem } {
  const checked = checkNewClient(form, dial);
  if (!checked.ok) return checked;
  return { ok: true, body: { ...checked.customer, locale: form.locale } };
}

/** Only what changed (null = nothing), or the first thing to fix. An empty email removes it. */
export function contactsChange(
  client: CustomerDetail,
  form: ContactsForm,
  dial: string,
): { ok: true; change: ContactsChange | null } | { ok: false; problem: ClientProblem } {
  const checked = checkNewClient(form, dial);
  if (!checked.ok) return checked;
  const { name, phone, email } = checked.customer;
  const original = contactsForm(client);
  const change: ContactsChange = {};
  if (name !== original.name) change.name = name;
  if (phone !== normalizePhone(original.phone, dial)) change.phone = phone;
  if ((email ?? '') !== original.email) change.email = email ?? null;
  if (form.locale !== original.locale) change.locale = form.locale;
  return { ok: true, change: Object.keys(change).length > 0 ? change : null };
}

/** Attach a server validation error to the same field as local validation. */
export function contactFieldProblem(error: unknown): ClientProblem | null {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') return null;
  for (const { path } of error.details) {
    if (path === 'name' || path === 'phone' || path === 'email') return path;
  }
  return null;
}

/** Why the new card was refused when the client is already there: which field, and their card. */
export function existingClient(
  error: unknown,
): { field: 'phone' | 'email'; id: string | null } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const field =
    error.code === 'CUSTOMER_PHONE_EXISTS'
      ? 'phone'
      : error.code === 'CUSTOMER_EMAIL_EXISTS'
        ? 'email'
        : null;
  if (!field) return null;
  const id = error.details.find((d) => d.path === 'customerId')?.message.trim() || null;
  return { field, id };
}
