import type { Page } from '@playwright/test';
import type { Locale } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';

/** A client who is not signed in: who they are is asked after the time, and a code is sent. */
export async function fillGuestDetails(
  page: Page,
  details: { name: string; phone: string; email: string },
  locale: Locale = 'pl',
) {
  const t = DICTIONARIES[locale].book;
  await page.getByLabel(t.name, { exact: true }).fill(details.name);
  await page.getByLabel(t.phone, { exact: true }).fill(details.phone);
  await page.getByLabel(t.email, { exact: true }).fill(details.email);
}

export const sendGuestCode = (page: Page, locale: Locale = 'pl') =>
  page.getByRole('button', { name: DICTIONARIES[locale].book.sendCode, exact: true }).click();

/** The sixth digit books the visit: there is no button after it. */
export const enterGuestCode = (page: Page, code: string, locale: Locale = 'pl') =>
  page.getByLabel(DICTIONARIES[locale].book.codeTitle, { exact: true }).fill(code);
