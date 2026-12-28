import { expect, test, type Page } from '@playwright/test';
import type { TillClose } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

let server: Awaited<ReturnType<typeof serveApp>>['server'];
test.afterEach(() => {
  server?.close();
});
test.beforeEach(async ({ page }) => {
  const today = '2026-11-26';
  const yesterday = '2026-11-25';
  const base = '/v1/organizations/org/locations/salon';
  const location = { id: 'salon', name: 'Salon DY', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const app = await serveApp('mobile-business');
  server = app.server;

  await page.clock.setFixedTime(new Date(today + 'T00:01:00+01:00'));
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const from = searchParams.get('from');
    if (pathname === base + '/reports/till-close') {
      const date = searchParams.get('date');
      const report: TillClose = {
        date: date!,
        currency: 'PLN',
        expectedCashGrosze: 2500,
        visitsCashGrosze: 2500,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
        movements: [],
        close: null,
        unclosedDay: date === today ? yesterday : null,
      };
      return route.fulfill({ json: report });
    }
    const replies: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'test' },
      '/v1/me': {
        user: { id: 'owner' },
        organizations: [{ id: 'org', role: 'owner', name: 'DY' }],
      },
      '/v1/organizations/org/locations': [location],
      '/v1/organizations/org/permissions': { me: { role: 'owner', permissions: {} } },
      [base + '/calendar']: { from, to: from, location, staff: [], appointments: [] },
      [base + '/reports']: {
        from,
        to: from,
        location,
        scope: 'location',
        totals: { completed: 1, paid: 1, revenueGrosze: 2500 },
        payments: [],
        tips: { totalGrosze: 0 },
      },
    };
    return pathname in replies
      ? route.fulfill({ json: replies[pathname] })
      : route.fulfill({ status: 404 });
  });

  await page.goto(app.url);
});
const d = pl.day;
async function yesterday(page: Page) {
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.getByTestId('till-reminder').getByRole('button', { name: d.tillUnclosedOpen }).click();
  return page.getByTestId('till');
}
test('retry yesterday’s withdrawal after a restart, then change the amount', async ({ page }) => {
  const keys: string[] = [];
  await page.route('**/reports/till-movements', (route) => {
    expect(route.request().postDataJSON().date).toBe('2026-11-25');
    keys.push(route.request().headers()['idempotency-key']!);
    // Restart while the first POST is still in flight, before the app can handle any response.
    if (keys.length === 1) return;
    if (keys.length === 3)
      return route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED' } } });
    return route.fulfill({ status: 503, json: {} });
  });
  const till = await yesterday(page);
  const more = till.getByRole('button', { name: pl.navigation.more });
  await more.click();
  await till.getByRole('button', { name: d.tillMove, exact: true }).click();
  const form = till.getByTestId('till-move-form');
  const amount = form.getByLabel(fill(d.tillMoveAmount, { currency: 'zł' }));
  await amount.fill('25');
  await form.getByLabel(d.tillMoveNote).fill('Bank');
  const save = form.getByRole('button', { name: d.tillSave });
  await save.click();
  await expect.poll(() => keys.length).toBe(1);
  await page.reload();
  await yesterday(page);
  await more.click();
  await expect(amount).toHaveValue('25');
  await save.click();
  await expect.poll(() => keys.length).toBe(2);
  await expect(form.getByRole('alert')).toBeVisible();
  expect(keys[0]).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
  expect(keys[1]).toBe(keys[0]);
  await amount.fill('26');
  await save.click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).not.toBe(keys[0]);
  await expect(form.getByRole('alert')).toBeVisible();
  await save.click();
  await expect.poll(() => keys.length).toBe(4);
  expect(keys[3]).toBe(keys[2]);
});
test('a colleague closed yesterday’s till while the count was open', async ({ page }) => {
  const till = await yesterday(page);
  await page.getByRole('button', { name: d.tillClose, exact: true }).click();
  const amount = till.getByLabel(fill(d.tillCounted, { currency: 'zł' }));
  await amount.fill('23,50');
  const closedAt = '2026-11-25T23:00:00.000Z';
  await page.route('**/reports/till-close?*', async (route) => {
    const date = new URL(route.request().url()).searchParams.get('date');
    if (date !== '2026-11-25') return route.fallback();
    return route.fulfill({
      json: {
        date,
        currency: 'PLN',
        movements: [],
        otherPayments: [],
        expectedCashGrosze: 2500,
        visitsCashGrosze: 2500,
        vouchersCashGrosze: 0,
        close: {
          closedAt,
          closedByName: 'Anna',
          countedCashGrosze: 2500,
          expectedCashGrosze: 2500,
          differenceGrosze: 0,
          note: null,
          nonCashChecked: false,
        },
      },
    });
  });
  // A restored count must use its original version even if the latest report has changed.
  await page.reload();
  await yesterday(page);
  await expect(amount).toHaveValue('23,50');
  const bodies: unknown[] = [];
  await page.route('**/reports/till-close', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  });
  const save = till.getByRole('button', { name: d.tillSave });
  await save.click();
  await expect(till.getByRole('alert')).toBeVisible();
  await expect(amount).toHaveValue('23,50');
  expect(bodies[0]).toMatchObject({
    date: '2026-11-25',
    expectedClosedAt: null,
    countedCashGrosze: 2350,
  });
  await expect(till.getByRole('alert')).toContainText('Anna');
  expect(await till.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await save.click();
  await expect.poll(() => bodies[1]).toMatchObject({ expectedClosedAt: closedAt });
});
