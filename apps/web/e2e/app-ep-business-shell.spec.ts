import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const locations = ['Mokotów', 'Wola'].map((name, index) => ({
  id: String(index),
  name,
  city: 'Warszawa',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
}));
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tokenKey = 'beauty.business.refreshToken';

async function setup(page: Page, role: 'owner' | 'manager' | 'staff') {
  const reads = { refresh: 0, locations: 0 };
  await page.addInitScript((key) => localStorage.setItem(key, 'saved'), tokenKey);
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/auth/refresh', (route) => {
    reads.refresh++;
    return route.fulfill({ json: { accessToken: 'access', refreshToken: 'renewed' } });
  });
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: { user: { id: 'person' }, organizations: [{ id: 'org', name: 'Studio', role }] },
    }),
  );
  await page.route('**/v1/organizations/org/locations', (route) => {
    reads.locations++;
    return route.fulfill({ json: locations });
  });
  return reads;
}

test('a saved session recovers from network loss before and after token rotation', async ({
  page,
}) => {
  const reads = await setup(page, 'owner');
  await page.route('**/v1/auth/refresh', (route) => route.abort(), { times: 1 });
  await page.route('**/v1/organizations/org/locations', (route) => route.abort(), { times: 1 });
  await page.goto(app.url);
  const error = page.getByRole('alert');
  await expect(error).toHaveText(pl.offline.title);
  expect(await page.evaluate((key) => localStorage.getItem(key), tokenKey)).toBe('saved');
  // The first alert stays visible while refresh is pending. Wait for the second outage.
  await Promise.all([
    page.waitForEvent(
      'requestfailed',
      (request) => new URL(request.url()).pathname === '/v1/organizations/org/locations',
    ),
    button(page, pl.offline.retry).click(),
  ]);
  await expect(error).toHaveText(pl.offline.title);
  expect(await page.evaluate((key) => localStorage.getItem(key), tokenKey)).toBe('renewed');
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(button(page, 'Mokotów')).toBeVisible();
  expect(reads).toEqual({ refresh: 1, locations: 1 });
});

for (const role of ['owner', 'manager', 'staff'] as const) {
  test(`${role} returns to the right draft after switching salons`, async ({ page }) => {
    const reads = await setup(page, role);
    await page.goto(app.url);
    const code = page.getByRole('textbox', { name: pl.vouchers.code, exact: true });
    async function openVoucher(salon: string) {
      await button(page, salon).click();
      await openBusinessMenu(page, pl.vouchers.open);
    }
    async function leaveSalon() {
      await button(page, pl.vouchers.back).click();
      await button(page, pl.changeSalon).click();
    }
    await openVoucher('Mokotów');
    const check = button(page, pl.vouchers.check);
    const label = check.getByText(pl.vouchers.check, { exact: true });
    const fontSize = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await fontSize()).toBeCloseTo(normal * 1.3, 1);
    await check.click();
    await expect(code).toHaveAttribute('aria-invalid', 'true');
    await expect(code).toHaveAccessibleDescription(
      '! ' + fill(pl.salon.missing, { list: pl.vouchers.code }),
    );
    const bounds = await check.boundingBox();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await code.fill('FIRST');
    await expect(code).not.toHaveAttribute('aria-describedby', /.+/);
    await leaveSalon();
    await openVoucher('Wola');
    await expect(code).toHaveValue('');
    await code.fill('SECOND');
    await leaveSalon();
    await openVoucher('Mokotów');
    await expect(code).toHaveValue('FIRST');
    expect(reads).toEqual({ refresh: 1, locations: 1 });
  });
}

test('changing language keeps the session and signing out drops its salon drafts', async ({
  page,
}) => {
  const reads = await setup(page, 'owner');
  await page.goto(app.url);
  await button(page, 'Mokotów').click();
  await openBusinessMenu(page, pl.vouchers.open);
  await page.getByRole('textbox', { name: pl.vouchers.code }).fill('PRIVATE');
  await button(page, pl.vouchers.back).click();
  await button(page, `${pl.language}: Polski`).click();
  await button(page, 'EN · English').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await button(page, en.vouchers.open).click();
  await expect(page.getByRole('textbox', { name: en.vouchers.code })).toHaveValue('PRIVATE');
  expect(reads).toEqual({ refresh: 1, locations: 1 });
  await button(page, en.vouchers.back).click();
  await page.route('**/v1/auth/logout', (route) => route.fulfill({ status: 204 }));
  await button(page, en.signOut).click();
  await page.route('**/v1/auth/code', (route) => route.fulfill({ json: { channel: 'email' } }));
  await page.route('**/v1/auth/code/verify', (route) =>
    route.fulfill({ json: { accessToken: 'second-account', refreshToken: 'second-session' } }),
  );
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'second-person' },
        organizations: [{ id: 'org', role: 'staff', name: 'Studio' }],
      },
    }),
  );
  await page.getByRole('textbox', { name: en.signIn.contact }).fill('second@example.com');
  await button(page, en.signIn.sendCode).click();
  await page.getByRole('textbox', { name: en.signIn.code }).fill('123456');
  await button(page, en.signIn.confirm).click();
  await button(page, 'Mokotów').click();
  await page.getByRole('tab', { name: en.navigation.more, exact: true }).click();
  await button(page, en.vouchers.open).click();
  await expect(page.getByRole('textbox', { name: en.vouchers.code })).toHaveValue('');
  expect(reads).toEqual({ refresh: 1, locations: 2 });
});
