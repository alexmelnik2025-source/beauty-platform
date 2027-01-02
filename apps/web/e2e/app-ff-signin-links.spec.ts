import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { openVisitsSignIn } from './client-tabs';
import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
test.use({ viewport: { width: 320, height: 568 }, locale: 'pl-PL', isMobile: true });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => {
  app?.server.close();
});

test('retrying a dropped resend focuses the cleared code field', async ({ page }) => {
  let sends = 0;
  await page.route('**/v1/client/auth/code', (route) => {
    sends++;
    return sends === 2 ? route.abort('connectionreset') : route.fulfill({ json: {} });
  });
  await page.goto(app.url);
  await openVisitsSignIn(page);
  const email = page.getByRole('textbox', { name: t.signIn.email });
  const code = page.getByRole('textbox', { name: t.signIn.code });
  await email.fill('anna@example.com');
  await email.press('Enter');
  await expect(code).toBeFocused();
  await code.fill('123456');
  await page.getByRole('button', { name: t.signIn.resend }).click();
  await expect(code).toHaveValue('123456');
  await page.getByRole('button', { name: t.retry }).click();
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();
  expect(sends).toBe(3);
  await page.getByRole('button', { name: t.signIn.otherEmail }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveValue('anna@example.com');
});

test('the same unknown salon link can be opened again after a network failure and a 404', async ({
  page,
}) => {
  const url =
    app.url + '/pl/b/unknown-studio///?utm_source=qr&staff=00000000-0000-4000-8000-000000000001';
  let loads = 0;
  const missing = { status: 404, json: { error: { code: 'NOT_FOUND' } } };
  await page.route('**/v1/public/locations/unknown-studio', (route) => route.fulfill(missing));
  // A link with only a specialist opens the specialist's own page.
  await page.route('**/v1/public/locations/unknown-studio/specialists/*', (route) => {
    loads++;
    return loads === 1 ? route.abort('connectionreset') : route.fulfill(missing);
  });
  await page.goto(url);
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await page.getByRole('button', { name: t.retry }).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.notFound);
  // Back goes through the salon's page and the catalogue to the home screen.
  const back = page.getByRole('button', { name: t.book.back });
  await back.click();
  await expect(page.getByRole('alert')).toHaveText(t.error.notFound);
  await back.click();
  await expect(page.getByLabel(t.catalog.search, { exact: true })).toBeVisible();
  await back.click();
  await expect(page.getByRole('button', { name: homeWords('pl').search })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('alert')).toHaveText(t.error.notFound);
  expect(loads).toBe(3);
});
