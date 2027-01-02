import { expect, test } from '@playwright/test';
import { expectAuditTextFits, salon, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ isMobile: true, viewport: { width: 320, height: 800 }, locale: 'pl-PL' });

test('recover sign-in, reconcile a profile save, switch salons and expire the session at 130%', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const contact = page.getByLabel('E-mail lub telefon');
  const offline = page.getByTestId('offline-banner');
  const locations = '**/v1/organizations/org/locations';
  const other = { ...salon, id: 'other', name: 'Rynek' };
  const firstProfile = {
    id: 'first',
    userId: 'user',
    displayName: 'Anna Nowak',
    languages: ['pl'],
    active: true,
  };
  const secondProfile = {
    ...firstProfile,
    id: 'second',
    displayName: 'Anna Kowalska',
    languages: ['de'],
  };
  const tokens = { accessToken: 'test-access', refreshToken: 'test-refresh' };
  const refreshes: unknown[] = [];
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404 }));
  await page.route('**/v1/auth/code', (r) => r.fulfill({ json: { channel: 'email' } }));
  await page.route('**/v1/auth/code/verify', async (r) => {
    // Fulfilled routes bypass the browser's offline mode.
    if (!(await page.evaluate(() => navigator.onLine))) return r.abort('internetdisconnected');
    return r.fulfill({ json: tokens });
  });
  await page.route('**/v1/auth/refresh', (r) => {
    refreshes.push(r.request().postDataJSON());
    return r.fulfill({ status: 401, json: {} });
  });
  await page.route('**/v1/me', (r) =>
    r.fulfill({
      json: { user: { id: 'user' }, organizations: [{ id: 'org', name: 'Studio', role: 'staff' }] },
    }),
  );
  await page.route(locations, (r) => r.fulfill({ json: [salon, other] }));
  let confirmedByRead = false;
  await page.route(locations + '/loc/staff', (r) => {
    if (firstProfile.languages.includes('en')) confirmedByRead = true;
    return r.fulfill({ json: [firstProfile] });
  });
  await page.route(locations + '/other/staff', (r) => r.fulfill({ json: [secondProfile] }));

  await page.goto(preview());
  await expect(contact).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  await contact.fill('anna@example.org');
  await button('Wyślij kod').click();
  const code = page.getByLabel('Kod', { exact: true });
  await code.fill('012345');
  const confirm = button('Zaloguj się');
  await page.context().setOffline(true);
  await confirm.click();
  await expectAuditTextFits(offline.getByRole('alert'));
  await expect(code).toHaveValue('012345');
  await page.context().setOffline(false);
  await confirm.click();
  await expect(button(salon.name)).toBeEnabled();
  await expect(offline).toHaveCount(0);
  await button(salon.name).click();
  await openBusinessMenu(page, 'Mój profil');
  await expectAuditTextFits(page.getByText(firstProfile.displayName, { exact: true }));

  const writes: unknown[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(locations + '/loc/staff/first/languages', async (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1) {
      await pending;
      // The owner added Ukrainian while the specialist was editing.
      firstProfile.languages = ['pl', 'uk'];
      return r.fulfill({ status: 409, json: {} });
    }
    // The change committed before the server failed. A read should confirm it without another write.
    firstProfile.languages = body.languages;
    return r.fulfill({ status: 500, json: {} });
  });
  const english = page.getByRole('checkbox', { name: 'English' });
  const save = button('Zapisz języki');
  await button('Zmień').click();
  await english.click();
  try {
    await save.dblclick();
    await expect(save).toBeDisabled();
    await expect.poll(() => writes.length).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Coś poszło nie tak');
  await expect(english).toBeChecked();
  await save.click();
  await expect(page.getByRole('status')).toContainText('Języki zapisane');
  await expect(page.getByText('PL UA EN', { exact: true })).toBeVisible();
  expect(confirmedByRead).toBe(true);
  expect(writes).toEqual([{ languages: ['pl', 'en'] }, { languages: ['pl', 'uk', 'en'] }]);

  await button('‹ Wróć').click();
  await openBusinessMenu(page, 'Zmień salon');
  await button(other.name).click();
  await openBusinessMenu(page, 'Mój profil');
  await expectAuditTextFits(page.getByText(secondProfile.displayName, { exact: true }));
  await expect(page.getByText(other.name, { exact: true })).toBeVisible();
  await expect(page.getByText('DE', { exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(firstProfile.displayName);
  await button('Zmień').click();
  await expect(english).toBeVisible();
  await expect(english).not.toBeChecked();
  await english.click();
  let rejected = 0;
  await page.route(locations + '/other/staff/second/languages', (r) => {
    rejected++;
    return r.fulfill({ status: 401, json: {} });
  });
  await save.click();
  await expect(contact).toHaveValue('');
  await expect(page.locator('body')).not.toContainText(secondProfile.displayName);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('beauty.business.refreshToken')))
    .toBeNull();
  await page.reload();
  await expect(contact).toBeVisible();
  expect(rejected).toBe(1);
  expect(refreshes).toEqual([{ refreshToken: tokens.refreshToken }]);
});
