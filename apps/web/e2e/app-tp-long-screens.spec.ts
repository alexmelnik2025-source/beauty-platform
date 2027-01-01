import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { chooseReportYear } from './report-period';

const url = useAuditPreview();
const base = '**' + auditBase;
test.use({ viewport: { width: 390, height: 740 }, isMobile: true });
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T12:00:00Z'));
  await installAuditSession(page, 'owner');
});

async function reach(page: Page, row: Locator) {
  await page.mouse.move(160, 450);
  await expect(async () => {
    if (!(await row.count())) await page.mouse.wheel(0, 1700);
    await row.scrollIntoViewIfNeeded({ timeout: 300 });
    await expect(row).toBeInViewport({ timeout: 300 });
  }).toPass({ intervals: [80], timeout: 25000 });
}

const categories = Array.from({ length: 15 }, (_, i) => ({
  id: String(i),
  name: 'Grupa ' + (i + 1),
  sortOrder: i,
  version: 1,
}));
const services = Array.from({ length: 200 }, (_, i) => ({
  id: 's' + i,
  name: 'Usługa ' + (i + 1),
  active: true,
  categoryId: String(Math.floor((i * 15) / 200)),
  sortOrder: i,
  staffIds: ['anna'],
  durationMinutes: 30,
  priceGrosze: 9000,
  bufferMinutes: 0,
  version: 1,
}));
test('catalogue scrolls across categories and finds the last service', async ({ page }) => {
  await page.route(base + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
  await page.route(base + '/staff', (r) =>
    r.fulfill({
      json: [
        { id: 'anna', displayName: 'Anna', active: true, serviceIds: services.map((s) => s.id) },
      ],
    }),
  );
  await page.route(base + '/services', (r) => r.fulfill({ json: services }));
  await page.route(base + '/service-categories', (r) => r.fulfill({ json: categories }));
  await page.goto(url());
  await openBusinessMenu(page, t.services.open);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const last = button('Usługa 200');
  await expect(button('Usługa 1')).toBeVisible();
  await expect(last).toHaveCount(0);
  await reach(page, last);
  await last.click();
  await expect(last).toHaveAttribute('aria-expanded', 'true');
  const search = page.getByRole('textbox', { name: t.navigation.searchServices });
  await search.scrollIntoViewIfNeeded();
  await search.pressSequentially('Usługa 200');
  await expect(button('Usługa 1')).toHaveCount(0);
  await expect(last).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Grupa 15' })).toBeVisible();
  await search.fill('');
  await expect(button('Usługa 1')).toBeVisible();
});

test('client can page to visit 300 and purchase 100', async ({ page }) => {
  const visits = Array.from({ length: 300 }, (_, i) => ({
    id: 'v' + i,
    locationId: 'loc',
    start: new Date(Date.UTC(2025, 0, 300 - i, 9)).toISOString(),
    status: 'completed',
    serviceName: 'Wizyta ' + (i + 1),
    staffName: 'Anna',
  }));
  const purchases = visits.slice(0, 100).map((v, i) => ({
    appointmentId: v.id,
    start: v.start,
    name: 'Produkt ' + (i + 1),
    quantity: 1,
    totalGrosze: 2500,
    currency: 'PLN',
  }));
  const customer = {
    id: 'tp',
    name: 'Ola TP',
    phone: null,
    email: null,
    locale: 'pl',
    version: 1,
    tags: [],
    marketingConsent: null,
    visits,
    summary: { completed: 300 },
    products: { purchases, totals: [{ currency: 'PLN', amountGrosze: 250000, quantity: 100 }] },
  };
  const path = '**/v1/organizations/org/customers';
  await page.route(path + '?*', (r) => r.fulfill({ json: [customer] }));
  await page.route(path + '/tp', (r) => r.fulfill({ json: customer }));
  await page.goto(url());
  await page.getByRole('tab', { name: t.clients.open, exact: true }).click();
  await page.getByRole('button', { name: t.clients.card + ': ' + customer.name }).click();
  const more = (title: string) =>
    page.getByRole('button', { name: t.navigation.more + ': ' + title, exact: true });
  await expect(page.getByText(/^Wizyta \d+ · Anna$/)).toHaveCount(20);
  await expect(page.getByText(/^Produkt \d+$/)).toHaveCount(20);
  for (let i = 20; i < 300; i += 20) await more(t.clients.history).click();
  await reach(page, page.getByText('Wizyta 300 · Anna', { exact: true }));
  const products = more(await page.getByTestId('client-products').innerText());
  for (let i = 20; i < 100; i += 20) await products.click();
  await reach(page, page.getByText('Produkt 100', { exact: true }));
});
function emptyReport(url: URL) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    services: [],
    categories: [],
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0, quantity: 0, items: [], suppliers: [] },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}
test('yearly report scrolls to the last specialist, service and day', async ({ page }) => {
  const r = t.reports;
  await page.route(base + '/reports?*', (route) => {
    const report = emptyReport(new URL(route.request().url()));
    const year = report.from === '2026-01-01' && report.to === '2026-12-31';
    const row = {
      completed: 1,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      revenueGrosze: 9000,
    };
    return route.fulfill({
      json: {
        ...report,
        totals: {
          ...report.totals,
          visits: 150,
          completed: 150,
          paid: 150,
          revenueGrosze: 1350000,
        },
        payouts: [],
        ownerEarningsGrosze: 1350000,
        series: [],
        servicesRanking: { best: [], worst: [], unsold: [] },
        staff: year
          ? Array.from({ length: 25 }, (_, i) => ({
              ...row,
              id: 'm' + i,
              displayName: 'Mistrz ' + (i + 1),
            }))
          : [],
        services: year ? services.slice(0, 150).map(({ id, name }) => ({ ...row, id, name })) : [],
        days: year
          ? Array.from({ length: 365 }, (_, i) => ({
              date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
              completed: 1,
              revenueGrosze: 9000,
            }))
          : [],
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, r.open);
  await chooseReportYear(page, 2026);
  await page.getByTestId('report-open-team').click();
  await expect(page.getByText('Mistrz 1', { exact: true })).toBeVisible();
  const all = page.getByRole('button', { name: 'Pokaż wszystkie', exact: true });
  await expect(page.getByText('Mistrz 6', { exact: true })).toHaveCount(0);
  await all.click();
  await reach(page, page.getByText('Mistrz 25', { exact: true }));
  await page.getByRole('button', { name: '‹ Raporty', exact: true }).click();
  await page.getByTestId('report-open-services').click();
  await all.first().click();
  await reach(page, page.getByText('Usługa 150', { exact: true }));
  const byDay = page.getByTestId('report-days');
  const days = byDay.getByRole('button', { name: /zł/ });
  await expect(days).toHaveCount(5);
  await byDay.getByRole('button', { name: 'Pokaż wszystkie' }).click();
  await expect.poll(() => days.count()).toBeGreaterThan(5);
  expect(await days.count()).toBeLessThan(365);
  await reach(page, page.getByTestId('report-days').getByRole('button', { name: /31 gru/ }));
});
