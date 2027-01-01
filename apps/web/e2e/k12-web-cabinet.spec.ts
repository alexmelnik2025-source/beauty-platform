import { expect, test, type Page } from '@playwright/test';
import { teamReport } from './my-analysis-fixture';
import { salonVisit } from './visit-fixture';

const date = '2027-01-05';
async function cabinet(page: Page, currency: string) {
  const location = {
    id: 'loc',
    name: 'Studio',
    timezone: 'Europe/Warsaw',
    currency,
    slotStepMinutes: 15,
  };
  const visit = salonVisit(date);
  const client = {
    ...visit.customer,
    phone: '+48600100200',
    locale: 'pl',
    tags: [],
    version: 1,
    visits: [],
    summary: {},
    products: { purchases: [], totals: [] },
  };
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: {
      user: { id: 'owner', name: 'Anna', emailVerified: true },
      organizations: [{ id: 'org', name: 'Studio', role: 'owner' }],
    },
    permissions: { me: { role: 'owner', access: 'full', permissions: {} } },
    locations: [location],
    loc: location,
    calendar: {
      location,
      staff: [{ ...visit.staff, days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }] }],
      timeOff: [],
      blocks: [],
      appointments: [visit],
    },
    visit: { ...visit, history: [], availableBonusGrosze: 0, owedGrosze: 0 },
    coupons: { tier: null, applied: [], available: [] },
    reservations: { reservations: [], toHandGrosze: 0 },
    photos: { items: [], deleteAfter: null },
    products: { products: [], sold30Days: [], reserved: [] },
    customers: [client],
    program: { enabled: false },
    tags: { tags: [] },
    segments: {},
    'staff-alert-settings': { version: 1, tillDifferenceGrosze: 1000 },
  };
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname.split('/').pop()!;
    if (url.pathname.endsWith('/customers/ewa')) return route.fulfill({ json: client });
    if (url.pathname.endsWith('/loyalty/accounts/ewa'))
      return route.fulfill({
        json: { balance: 0, lifetimeEarned: 0, coupons: [], transactions: [] },
      });
    if (url.pathname.endsWith('/cancellation-guard/clients/ewa'))
      return route.fulfill({ json: { enabled: false, rule: 'salon', history: [], reasons: [] } });
    if (url.pathname.endsWith('/appointments/visit/products'))
      return route.fulfill({ json: { sales: [], usedProductIds: [] } });
    if (key === 'reports')
      return route.fulfill({ json: { ...teamReport(url), location, series: [] } });
    if (key === 'staff-alert-settings' && route.request().method() === 'PUT')
      data[key] = route.request().postDataJSON();
    return route.fulfill({ json: data[key] ?? [] });
  });
}

async function fits(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

for (const width of [320, 768]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true });
    test('calendar shows the booked visit', async ({ page }) => {
      await cabinet(page, 'EUR');
      await page.goto('/pl/app/calendar?date=' + date);
      const event = page.locator('button.event').filter({ hasText: 'Ewa Testowa' });
      await expect(event).toBeVisible();
      await fits(page);
      await event.click();
      await expect(page.getByRole('dialog')).toContainText('Strzyżenie');
      await fits(page);
    });
    test('clients list opens the matching customer', async ({ page }) => {
      await cabinet(page, 'EUR');
      await page.goto('/pl/app/clients');
      const row = page.locator('.list-row').filter({ hasText: 'Ewa Testowa' });
      await expect(row).toBeVisible();
      await fits(page);
      await row.click();
      await expect(page.getByRole('dialog').locator('input[name="name"]')).toHaveValue(
        'Ewa Testowa',
      );
      await fits(page);
    });
    test('report shows salon revenue in euros', async ({ page }) => {
      await cabinet(page, 'EUR');
      await page.goto('/pl/app/reports');
      await expect(page.getByTestId('report-totals')).toContainText(/900,00\s*€/);
      await fits(page);
    });
    for (const [locale, currency, label] of [
      ['pl', 'EUR', 'EUR'],
      ['en', 'EUR', 'EUR'],
      ['uk', 'EUR', 'EUR'],
      ['ru', 'EUR', 'EUR'],
      ['en', 'PLN', 'zł'],
    ] as const) {
      test(
        'notification limits use salon currency in ' + locale + ' ' + currency,
        async ({ page }) => {
          await cabinet(page, currency);
          await page.goto('/' + locale + '/app/notifications');
          const settings = page
            .locator('details')
            .filter({ has: page.locator('option[value="1000"]') });
          await settings.locator('summary').click();
          const limit = settings.getByRole('combobox');
          await expect(limit).toHaveValue('1000');
          await fits(page);
          expect(await limit.locator('option').allTextContents()).toEqual(
            [5, 10, 20, 50, 100].map((amount) => amount + ' ' + label),
          );
          await limit.selectOption('5000');
          const saved = page.waitForRequest(
            (req) => req.method() === 'PUT' && req.url().endsWith('/staff-alert-settings'),
          );
          await settings.getByRole('button').click();
          expect((await saved).postDataJSON().tillDifferenceGrosze).toBe(5000);
          await expect(settings.getByRole('status')).toBeVisible();
          await expect(limit).toHaveValue('5000');
        },
      );
    }
  });
}
