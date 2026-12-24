import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { expect, test, type Locator } from '@playwright/test';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

// Scroll through the window as a user would. The last row need not exist in the DOM yet.
async function scrollList(anchor: Locator, end: boolean) {
  await anchor.evaluate((element, end) => {
    for (let view: HTMLElement | null = element as HTMLElement; view; view = view.parentElement) {
      if (
        view.scrollHeight > view.clientHeight &&
        /auto|scroll/.test(getComputedStyle(view).overflowY)
      ) {
        view.scrollTop = end ? view.scrollHeight : 0;
        return;
      }
    }
    throw new Error('Missing scrollable list');
  }, end);
}

test('a long inventory keeps the edited product when its row leaves the window', async ({
  page,
}) => {
  const products = Array.from({ length: 250 }, (_, index) => ({
    id: String(index),
    name: 'Produkt ' + index,
    active: true,
    priceGrosze: 2500,
    stockQuantity: 8,
    lowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    catalogProductId: null,
    inSalonShop: false,
    inMarketplace: false,
  }));
  let reads = 0;
  await page.route('**' + auditBase + '/products', (route) => {
    reads++;
    return route.fulfill({ json: { products, sold30Days: [] } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
  const row = (name: string) => page.getByRole('button', { name, exact: true });
  const search = page.getByTestId('products-search');
  await expect(row('Produkt 0')).toBeVisible();
  await expect(row('Produkt 249')).toHaveCount(0);
  expect(reads).toBe(1);
  await expect(async () => {
    await scrollList(search, true);
    await expect(row('Produkt 249')).toBeInViewport({ timeout: 100 });
  }).toPass({ timeout: 20000, intervals: [16, 50] });
  await row('Produkt 249').click();
  await row('Zmień produkt — Produkt 249').click();
  const field = page.getByRole('textbox', { name: 'Nazwa produktu', exact: true });
  await field.fill('Zmieniona nazwa');
  await field.blur();
  await row('‹ Wróć').click();
  await expect(async () => {
    await scrollList(search, false);
    await expect(field).toHaveCount(0, { timeout: 100 });
  }).toPass({ timeout: 20000, intervals: [16, 50] });
  await search.fill('Produkt 249');
  await expect(field).toHaveValue('Zmieniona nazwa');
  await row('Anuluj').click();
  await expect(row('Produkt 249')).toBeVisible();
  await search.fill('');
  await expect(async () => {
    await scrollList(search, false);
    await expect(page.getByText('Produkt 0', { exact: true })).toBeVisible({ timeout: 100 });
    await expect(page.getByText('Produkt 249', { exact: true })).toHaveCount(0, { timeout: 100 });
  }).toPass({ timeout: 20000, intervals: [16, 50] });
  await row('Produkt 0').click();
  await expect(page.getByRole('switch', { name: simpleShopWords.pl.salon })).not.toBeChecked();
});

test('clients load the next page only when requested', async ({ page }) => {
  const offsets: number[] = [];
  await page.route('**/v1/organizations/org/customers?*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    offsets.push(offset);
    const clients = Array.from({ length: offset === 0 ? 50 : 1 }, (_, index) => ({
      id: String(index + offset),
      name: 'Klient ' + (index + offset),
    }));
    return route.fulfill({ json: clients });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: 'Klienci', exact: true }).click();
  await expect(page.getByText('Klient 0', { exact: true })).toBeVisible();
  const more = page.getByRole('button', { name: 'Pokaż więcej klientów', exact: true });
  // Scroll to the action through the list so the last rows are measured.
  const header = page.getByRole('heading', { name: 'Klienci', exact: true });
  await expect(async () => {
    await scrollList(header, true);
    await expect(more).toBeInViewport({ timeout: 100 });
  }).toPass({ timeout: 20000, intervals: [16, 50] });
  expect(offsets).toEqual([0]);
  await more.click();
  await expect(page.getByText('Klient 50', { exact: true })).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(offsets).toEqual([0, 50]);
});

test('a long service breakdown scrolls to the last service and the following report sections', async ({
  page,
}) => {
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json: {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        scope: 'location',
        location: { currency: 'PLN' },
        totals: {
          visits: 250,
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
        services: Array.from({ length: 250 }, (_, index) => ({
          id: String(index),
          name: 'Usługa ' + index,
          completed: 1,
          noShow: 0,
          paid: 1,
          revenueGrosze: 1000,
          cancelledByClient: 0,
          cancelledBySalon: 0,
        })),
        categories: [],
        staff: [],
        weekdays: [],
        days: [],
        payments: [],
        busyHours: [],
        topClients: [],
        unbookedServices: [],
        tips: { totalGrosze: 0, staff: [] },
        products: { totalGrosze: 0 },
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
      },
    });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, 'Raporty');
  await page.getByTestId('report-open-services').click();
  const header = page.getByRole('heading', { name: 'Usługi', exact: true });
  await expect(page.getByText('Usługa 0', { exact: true })).toBeVisible();
  await expect(page.getByText('Usługa 5', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Pokaż wszystkie' }).click();
  const last = page.getByText('Usługa 249', { exact: true });
  await expect(last).toHaveCount(0);
  await expect(async () => {
    await scrollList(header, true);
    await expect(last).toBeAttached({ timeout: 100 });
    await last.scrollIntoViewIfNeeded({ timeout: 1000 });
    await expect(last).toBeInViewport({ timeout: 100 });
  }).toPass({ timeout: 20000, intervals: [16, 50] });
  await page.getByRole('button', { name: '‹ Raporty', exact: true }).click();
  await page.getByTestId('report-open-team').click();
  await expect(page.getByTestId('report-commissions')).toBeVisible();
});
