import { expect, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enterGuestCode, sendGuestCode } from './guest-booking';
import { listTo, textOf } from './mailpit';

export async function mockBookingAccount(page: Page, locale = 'pl') {
  const person = { id: 'booking-client', email: 'anna@example.com', locale };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'booking-test'));
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email: person.email, name: null, phone: null } }),
  );
  await page.route('**/v1/client/appointments?scope=*', (r) => r.fulfill({ json: { items: [] } }));
}

export async function signInForBooking(page: Page, email: string, checkWrongCode = false) {
  const t = DICTIONARIES.pl.signIn;
  const existing = new Set((await listTo(email)).map((message) => message.ID));
  await page.getByRole('textbox', { name: t.email, exact: true }).fill(email);
  await page.getByRole('button', { name: t.sendCode, exact: true }).click();
  const latest = async () =>
    (await listTo(email)).find(
      (message) =>
        !existing.has(message.ID) && /Kod logowania do Twoich wizyt/.test(message.Subject),
    );
  await expect.poll(latest, { timeout: 20000 }).toBeTruthy();
  const mail = await textOf((await latest())!.ID);
  const code = /\b(\d{6})\b/.exec(mail)![1]!;
  const field = page.getByRole('textbox', { name: t.code, exact: true });
  const confirm = page.getByRole('button', { name: t.confirm, exact: true });
  if (checkWrongCode) {
    await field.fill(code === '000000' ? '111111' : '000000');
    await confirm.click();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field.locator('..').getByRole('alert')).toContainText('Kod jest nieprawidłowy');
  }
  await field.fill(code);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await confirm.click();
}

/**
 * A client who is not signed in, with the details already typed after the time: the code from the
 * booking email books the visit and signs them in.
 */
export async function confirmWithBookingCode(page: Page, email: string, checkWrongCode = false) {
  const t = DICTIONARIES.pl;
  const existing = new Set((await listTo(email)).map((message) => message.ID));
  await page.getByRole('textbox', { name: t.book.email, exact: true }).fill(email);
  await sendGuestCode(page);
  const latest = async () =>
    (await listTo(email)).find(
      (message) => !existing.has(message.ID) && /Kod potwierdzenia/.test(message.Subject),
    );
  await expect.poll(latest, { timeout: 20000 }).toBeTruthy();
  const code = /\b(\d{6})\b/.exec(await textOf((await latest())!.ID))![1]!;
  if (checkWrongCode) {
    await enterGuestCode(page, code === '000000' ? '111111' : '000000');
    const field = page.getByRole('textbox', { name: t.book.codeTitle, exact: true });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert')).toContainText('Kod jest nieprawidłowy');
  }
  await enterGuestCode(page, code);
}
