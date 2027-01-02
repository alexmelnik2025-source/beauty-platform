import { expect, test, type Page } from '@playwright/test';
import type { AccountDeletion } from '@beauty/api-client';
import { deleteAccountWords } from '../lib/i18n/deleteAccount';
import { LOCALES } from '../lib/i18n/languages';
import { ru } from '../lib/i18n/ru';
import { blocked, manySalons, oneSalon, refusal } from './delete-account-fixture';

/** "Delete account" on the site, also as a public link (owner 01.01.2027). The API is mocked. */
const w = deleteAccountWords.ru;
const email = 'anna@example.com';
const shots = process.env.LANG_SHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/web-${name}.png`, fullPage: true });
};

async function mock(page: Page, preview: () => AccountDeletion | null) {
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = preview();
    if (!data) return route.fulfill(refusal(401, 'UNAUTHORIZED'));
    if (path === '/v1/client/me')
      return route.fulfill({
        json: { id: 'a', email, locale: 'ru', receiveVisitSummary: true },
      });
    if (path === '/v1/client/account/deletion') return route.fulfill({ json: data });
    return route.fulfill({ json: { items: [], total: 0 } });
  });
}

const noOverflow = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });

  test('the cabinet leads to the page, which deletes after a lost answer too', async ({ page }) => {
    await mock(page, () => oneSalon);
    await page.goto('/ru/c');
    const link = page.getByRole('link', { name: w.link, exact: true });
    await expect(link).toBeVisible();
    await shot(page, '1-cabinet');
    await link.click();
    await expect(page.getByRole('heading', { name: w.title })).toBeVisible();
    await expect(page.getByText('K7MP 4RTX')).toBeVisible();
    await expect(page.getByText(/^Стрижка · 22 января, /)).toBeVisible();
    await expect(page.getByRole('link', { name: w.keep })).toHaveAttribute('href', '/ru/c');
    await shot(page, '2-preview');

    let asked = 0;
    await page.route('**/v1/client/account/delete', (route) =>
      ++asked === 1 ? route.abort() : route.fulfill({ json: { visits: oneSalon.visits } }),
    );
    const forever = page.getByRole('button', { name: w.forever });
    await forever.click();
    await expect(page.locator('#deletion-error')).toHaveText(ru.errors.network);
    await forever.click();
    await expect(page.getByRole('heading', { name: w.done })).toBeVisible();
    await expect(page.getByText('Визит 22 января отменён.')).toBeVisible();
    await shot(page, '3-done');
  });

  test('the public link signs in first; an old sign-in is confirmed with a code', async ({
    page,
  }) => {
    let signedIn = false;
    let preview = manySalons;
    await mock(page, () => (signedIn ? preview : null));
    let sent = 0;
    await page.route('**/v1/client/auth/code', (route) => {
      sent++;
      return route.fulfill({ status: 202, json: { sent: true } });
    });
    await page.route('**/v1/client/auth/verify', (route) => {
      signedIn = true;
      return route.fulfill({
        json: {
          token: 't',
          expiresAt: '2028-01-01T00:00:00.000Z',
          person: { id: 'a', email, locale: 'ru', receiveVisitSummary: true },
        },
      });
    });
    const answers = [
      refusal(403, 'CONFIRMATION_REQUIRED'),
      refusal(400, 'INVALID_CODE'),
      refusal(409, 'ACCOUNT_CHANGED'),
    ];
    await page.route('**/v1/client/account/delete', (route) => {
      const answer = answers.shift();
      if (!answers.length) preview = oneSalon;
      return route.fulfill(answer ?? { json: { visits: manySalons.visits } });
    });

    await page.goto('/ru/c/delete-account');
    await expect(page.getByRole('heading', { name: w.title })).toBeVisible();
    await page.locator('input[type="email"]').fill(email);
    await shot(page, '4-sign-in');
    await page.getByRole('button', { name: ru.visits.sendCode }).click();
    await page.getByLabel(ru.visits.code).fill('111111');
    await page.getByRole('button', { name: ru.visits.signIn }).click();
    await expect(page.getByText('AB12 CD34')).toBeVisible();
    await shot(page, '5-many');

    // Signed in just now as far as this page knows; the server wants a code all the same.
    preview = { ...manySalons, codeRequired: false };
    await page.reload();
    const forever = page.getByRole('button', { name: w.forever });
    await forever.click();
    const code = page.locator('#deletion-code');
    await expect(code).toBeFocused();
    expect(sent).toBe(2);
    await forever.click();
    await expect(page.locator('#deletion-code-error')).toHaveText(ru.booking.codeIncomplete);
    await code.fill('123456');
    await forever.click();
    await expect(page.locator('#deletion-code-error')).toHaveText(ru.errors.INVALID_CODE);
    await shot(page, '6-code');
    await forever.click();
    await expect(page.getByText(w.changed)).toBeVisible();
    await expect(code).toHaveCount(0);
    await forever.click();
    await expect(page.getByText(w.salonsTold)).toBeVisible();
  });

  test('an order on its way must be finished first', async ({ page }) => {
    await mock(page, () => blocked);
    await page.goto('/ru/c/delete-account');
    await expect(page.getByText(w.blocked)).toBeVisible();
    await expect(page.getByRole('button', { name: w.forever })).toBeDisabled();
    await shot(page, '7-blocked');
  });
});

test.describe('320px', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test('several salons and currencies fit in every language', async ({ page }) => {
    test.setTimeout(180_000);
    await mock(page, () => ({ ...manySalons, blockers: blocked.blockers }));
    for (const locale of LOCALES) {
      await page.goto(`/${locale}/c/delete-account`);
      await expect(page.getByText('AB12 CD34')).toBeVisible();
      await expect(
        page.getByRole('button', { name: deleteAccountWords[locale].forever }),
      ).toBeVisible();
      await noOverflow(page);
      await shot(page, `320-${locale}`);
    }
  });
});
