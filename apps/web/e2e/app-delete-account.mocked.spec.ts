import { expect, test, type Page } from '@playwright/test';
import type { AccountDeletion } from '@beauty/api-client';
import { DICTIONARIES, LOCALES } from '../../mobile-client/src/i18n';
import { deleteAccountWords } from '../../mobile-client/src/screens/deleteAccountWords';
import { openClientTab } from './client-tabs';
import { blocked, manySalons, oneSalon, refusal } from './delete-account-fixture';
import { serveApp } from './mobile-app';

/** "Delete account" in the client app (owner 01.01.2027, picture udalit-akkaunt). */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const shots = process.env.LANG_SHOTS;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/app-${name}.png` });
};
const fits = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[dir="auto"]')]
          .filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.textContent)
          .concat(document.documentElement.scrollWidth > innerWidth ? ['page'] : []),
      ),
    )
    .toEqual([]);

async function open(page: Page, locale: (typeof LOCALES)[number], preview: () => AccountDeletion) {
  const person = { id: 'a', email: 'anna@example.com', locale, receiveVisitSummary: true };
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('started')) return;
    sessionStorage.setItem('started', '1');
    localStorage.setItem('beauty.client.session', 'token');
    localStorage.setItem('beauty.client.locale', saved);
  }, locale);
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/client/me') return route.fulfill({ json: person });
    if (path === '/v1/client/me/contact') return route.fulfill({ json: { name: 'Anna' } });
    if (path === '/v1/client/account/deletion') return route.fulfill({ json: preview() });
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.goto(app.url);
  await openClientTab(page, 'profile');
}

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', isMobile: true });
  const w = deleteAccountWords.ru;
  const t = DICTIONARIES.ru;

  test('shows what goes and stays, deletes and ends signed out', async ({ page }) => {
    await open(page, 'ru', () => oneSalon);
    const link = page.getByRole('button', { name: w.link, exact: true });
    await link.scrollIntoViewIfNeeded();
    await shot(page, '1-profile');
    await link.click();
    await expect(page.getByText('K7MP 4RTX')).toBeVisible();
    await expect(page.getByText(/^Стрижка · 22 января, /)).toBeVisible();
    await shot(page, '2-preview');

    // "Keep" changes nothing.
    await page.getByRole('button', { name: w.keep, exact: true }).click();
    await link.click();

    const bodies: unknown[] = [];
    await page.route('**/v1/client/account/delete', (route) => {
      bodies.push(route.request().postDataJSON());
      // The first answer is lost on the way.
      return bodies.length === 1
        ? route.abort()
        : route.fulfill({ json: { visits: oneSalon.visits } });
    });
    const forever = page.getByRole('button', { name: w.forever, exact: true });
    await forever.click();
    await expect(page.getByRole('alert')).toContainText(t.error.network);
    await forever.click();
    await expect(page.getByText(w.done, { exact: true })).toBeVisible();
    await expect(page.getByText('Визит 22 января отменён.', { exact: true })).toBeVisible();
    await shot(page, '3-done');
    expect(bodies).toEqual([{ revision: 'r1' }, { revision: 'r1' }]);
    expect(await page.evaluate(() => localStorage.getItem('beauty.client.session'))).toBeNull();

    await page.getByRole('button', { name: w.ready, exact: true }).click();
    await expect(page.getByText(w.done, { exact: true })).toHaveCount(0);
    await openClientTab(page, 'visits');
    await expect(page.getByRole('button', { name: t.signIn.confirm, exact: true })).toBeVisible();
  });

  test('asks for a fresh code after an old sign-in and shows a changed account again', async ({
    page,
  }) => {
    let preview = manySalons;
    await open(page, 'ru', () => preview);
    const sent: unknown[] = [];
    await page.route('**/v1/client/auth/code', (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { sent: true } });
    });
    const answers = [refusal(400, 'INVALID_CODE'), refusal(409, 'ACCOUNT_CHANGED')];
    await page.route('**/v1/client/account/delete', (route) => {
      const { code } = route.request().postDataJSON();
      const answer = answers.shift();
      expect(code).toBe(answer ? '123456' : '654321');
      if (!answers.length) preview = { ...oneSalon, codeRequired: true, revision: 'r2' };
      return route.fulfill(answer ?? { json: { visits: manySalons.visits } });
    });
    await page.getByRole('button', { name: w.link, exact: true }).click();
    const forever = page.getByRole('button', { name: w.forever, exact: true });
    await forever.click();
    const code = page.getByLabel(t.signIn.code, { exact: true });
    await expect(code).toBeFocused();
    expect(sent).toEqual([{ email: 'anna@example.com', locale: 'ru' }]);
    await expect(forever).toBeDisabled();
    await code.fill('123456');
    await shot(page, '4-code');
    await forever.click();
    await expect(page.getByText(`! ${t.signIn.badCode}`, { exact: true })).toBeVisible();
    await forever.click();
    await expect(page.getByText(w.changed, { exact: true })).toBeVisible();
    await expect(code).toHaveCount(0);

    await forever.click();
    await code.fill('654321');
    await forever.click();
    await expect(page.getByText(w.salonsTold, { exact: true })).toBeVisible();
  });

  test('an order on its way must be finished first', async ({ page }) => {
    await open(page, 'ru', () => blocked);
    await page.getByRole('button', { name: w.link, exact: true }).click();
    await expect(page.getByText(w.blocked, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: w.forever, exact: true })).toBeDisabled();
    await shot(page, '5-blocked');
  });

  test('a session that ended elsewhere goes back to the app', async ({ page }) => {
    await open(page, 'ru', () => oneSalon);
    await page.route('**/v1/client/account/deletion', (route) =>
      route.fulfill(refusal(401, 'UNAUTHORIZED')),
    );
    await page.getByRole('button', { name: w.link, exact: true }).click();
    await expect(page.getByText(w.title, { exact: true })).toHaveCount(0);
  });
});

test.describe('320px', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true });
  for (const locale of LOCALES)
    test(`several salons and currencies fit in ${locale}`, async ({ page }) => {
      const w = deleteAccountWords[locale];
      await open(page, locale, () => ({ ...manySalons, blockers: blocked.blockers }));
      const link = page.getByRole('button', { name: w.link, exact: true });
      await link.scrollIntoViewIfNeeded();
      await fits(page);
      await link.click();
      await expect(page.getByText('AB12 CD34')).toBeVisible();
      await fits(page);
      if (shots)
        for (const [i, y] of [0, 500, 5000].entries()) {
          await page.mouse.move(160, 300);
          if (y) await page.mouse.wheel(0, y);
          await page.waitForTimeout(150);
          await shot(page, `320-${locale}-${i}`);
        }
    });
});
