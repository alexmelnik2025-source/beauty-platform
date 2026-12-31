import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

const org = '**/v1/organizations/em';
const vouchers = org + '/locations/salon/gift-vouchers';
const salon = { id: 'salon', name: 'Studio', timezone: 'Europe/Warsaw', currency: 'PLN' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function signIn(page: Page, role: 'staff' | 'manager') {
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'session'));
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply(page, '**/v1/auth/refresh', { accessToken: 'access', refreshToken: 'session' });
  await reply(page, '**/v1/me', {
    user: { id: 'user' },
    organizations: [{ id: 'em', role, name: salon.name }],
  });
  await reply(page, org + '/locations', [salon]);
}

test('manager retries the bonus program in an empty customer account', async ({ page }) => {
  await signIn(page, 'manager');
  const customer = { id: 'anna', name: 'Anna', email: null, phone: null };
  await reply(page, org + '/customers?*', [customer]);
  await reply(page, org + '/customers/anna', {
    ...customer,
    tags: [],
    note: null,
    marketingConsent: null,
    summary: {},
    visits: [],
    products: { purchases: [], totals: [] },
  });
  await reply(page, org + '/loyalty/accounts/anna', {
    customer: { id: 'anna' },
    mode: 'stamps',
    balance: 0,
    lifetimeEarned: 0,
    coupons: [],
    transactions: [],
  });
  let reads = 0;
  await page.route(org + '/loyalty/program', (route) =>
    ++reads === 1
      ? route.abort('internetdisconnected')
      : route.fulfill({ json: { enabled: true } }),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.clients.open, exact: true }).click();
  await button(page, pl.clients.card + ': Anna').click();
  await button(page, pl.navigation.more).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(page.getByText(pl.clients.bonus.programOff)).toHaveCount(0);
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(button(page, pl.clients.bonus.adjustOpen)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(2);
});

test('staff editing the code discards the previous check, even if its response arrives late', async ({
  page,
}) => {
  await signIn(page, 'staff');
  const v = pl.vouchers;
  const checked = {
    id: 'gift',
    code: 'ABCD1234',
    amountGrosze: 10000,
    balanceGrosze: 5000,
    soldDate: '2026-12-01',
    validUntil: null,
    recipient: null,
    status: 'active',
  };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(vouchers + '/code/' + checked.code, async (route) => {
    await gate;
    await route.fulfill({ json: { voucher: checked, uses: [] } });
  });
  await page.route(vouchers + '/code/NEW12345', (route) =>
    route.fulfill({ json: { voucher: { ...checked, id: 'next', code: 'NEW12345' }, uses: [] } }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, v.open);
  await expect(button(page, v.sell)).toHaveCount(0);
  const field = page.getByLabel(v.code, { exact: true });
  const check = button(page, v.check);
  const started = page.waitForRequest((r) => r.url().endsWith('/code/' + checked.code));
  await field.fill(checked.code);
  await check.click();
  await started;
  try {
    await field.fill('NEW12345');
    await check.click();
    await expect(page.getByText('NEW12345 · ' + v.statusActive)).toBeVisible();
  } finally {
    release();
  }
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(checked.code + ' · ' + v.statusActive)).toHaveCount(0);
  await expect(page.getByText('NEW12345 · ' + v.statusActive)).toBeVisible();
  await field.fill('');
  await expect(button(page, v.pay)).toHaveCount(0);
  await check.click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field.locator('..').getByRole('alert')).toContainText(
    fill(pl.salon.missing, { list: v.code }),
  );
});

test('manager corrects the voucher date and retries only the list after a confirmed sale', async ({
  page,
}) => {
  await signIn(page, 'manager');
  const v = pl.vouchers;
  const sold = {
    id: 'sold',
    code: 'SALE1234',
    amountGrosze: 10000,
    balanceGrosze: 10000,
    validUntil: null,
    recipient: null,
    status: 'active',
    soldDate: '2026-11-30',
  };
  let reads = 0;
  let sales = 0;
  await page.route(vouchers, async (route) => {
    if (route.request().method() === 'POST') {
      if (++sales === 1)
        return route.fulfill({ status: 400, json: { error: { code: 'VOUCHER_DATE_PAST' } } });
      return route.fulfill({ status: 201, json: sold });
    }
    if (++reads === 2) return route.abort('internetdisconnected');
    return route.fulfill({
      json: {
        vouchers: reads === 1 ? [] : [sold],
        activeBalanceGrosze: reads === 1 ? 0 : 10000,
        expiringSoon: { count: 0, balanceGrosze: 0, until: '2026-12-31' },
      },
    });
  });

  await page.goto(app.url);
  await openBusinessMenu(page, v.open);
  await expect(page.getByText(v.empty)).toBeVisible();
  await button(page, v.newTitle).click();
  await page.getByLabel(v.amount, { exact: true }).fill('100');
  const date = page.getByLabel(v.validUntilField, { exact: true });
  await date.fill('2025-01-01');
  await button(page, v.sell).click();
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(date.locator('..').getByRole('alert')).toContainText(v.errorDatePast);
  await date.fill('');
  await expect(date).not.toHaveAttribute('aria-invalid', 'true');
  await button(page, v.sell).evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByRole('status')).toHaveText(fill(v.sold, { code: sold.code }));
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(button(page, v.show + ' ' + sold.code)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(3);
  expect(sales).toBe(2);
});
