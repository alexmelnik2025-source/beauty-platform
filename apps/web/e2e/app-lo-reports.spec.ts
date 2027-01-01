import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { chooseReportPreset } from './report-period';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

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

for (const [locale, width, role] of [
  ['pl', 320, 'owner'],
  ['pl', 1280, 'staff'],
  ['en', 320, 'owner'],
  ['uk', 320, 'staff'],
  ['ru', 320, 'staff'],
] as const) {
  test.describe(`${locale} ${width} ${role}`, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true, locale });
    test('a free product stays itemized and exportable in the selected report', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, role, { viewOwnEarnings: true });
      await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const base = emptyReport(new URL(route.request().url()));
        const sold = base.from === '2026-11-01';
        return route.fulfill({
          json: {
            ...base,
            scope: role === 'staff' ? 'own' : 'location',
            totals: { ...base.totals, visits: Number(sold), completed: Number(sold) },
            products: {
              ...base.products,
              quantity: Number(sold),
              items: sold
                ? [{ name: 'Próbka', quantity: 1, totalGrosze: 0, marginGrosze: null }]
                : [],
            },
          },
        });
      });
      const requests: Route[] = [];
      await page.route('**' + auditBase + '/reports/products-csv?*', (route) => {
        requests.push(route);
      });
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(t.reports.open).click();
      const heading = page.getByRole('heading', { name: t.reports.title, exact: true });
      await expect(heading).toBeVisible();
      if (locale === 'pl') {
        const font = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await font();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await font()).toBeCloseTo(before * 1.3, 1);
      }
      await expect(page.getByText(t.reports.empty, { exact: true })).toBeVisible();
      await expect(page.getByTestId('report-products')).toHaveCount(0);
      await chooseReportPreset(page, 'lastMonth');
      await page.getByTestId('report-open-products').click();
      const products = page.getByTestId('report-products');
      await expectAuditTextFits(products.getByText('Próbka', { exact: true }));
      await expect(
        products.getByText(
          fill(t.reports.products, {
            amount: new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' }).format(
              0,
            ),
          }),
          { exact: true },
        ),
      ).toBeVisible();
      await button('‹ ' + t.reports.title).click();
      await page.getByTestId('report-open-files').click();
      const csv = button(t.reports.productsCsv);
      await expect(csv).toBeVisible();
      if (role === 'staff') {
        await expect(page.getByText(t.reports.ownHint, { exact: true })).toBeVisible();
        await expect(button(t.reports.commissionsSet)).toHaveCount(0);
      }
      if (locale !== 'pl') return;
      const bounds = await csv.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      await csv.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect.poll(() => requests.length).toBe(1);
      expect(Object.fromEntries(new URL(requests[0]!.request().url()).searchParams)).toEqual({
        from: '2026-11-01',
        to: '2026-11-30',
        locale,
      });
      const download = page.waitForEvent('download');
      await requests[0]!.fulfill({ contentType: 'text/csv', body: 'Produkt;Kwota\r\nPróbka;0,00' });
      expect((await download).suggestedFilename()).toBe('products-2026-11-01-2026-11-30.csv');
      expect(requests).toHaveLength(1);
    });
  });
}

test('a typical booking lead time of one day is said in the singular', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const base = emptyReport(new URL(route.request().url()));
    return route.fulfill({
      json: {
        ...base,
        totals: { ...base.totals, visits: 1, completed: 1 },
        leadTime: { visits: 1, medianDays: 1, buckets: [] },
      },
    });
  });
  await page.goto(app.url);
  const t = DICTIONARIES.pl;
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.reports.open, exact: true }).click();
  await page.getByTestId('report-open-clients').click();
  await expect(page.getByTestId('report-lead-time')).toContainText('· zwykle 1 dzień');
});

for (const width of [320, 1280]) {
  test.describe('Kasa ' + width, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true, locale: 'pl' });
    test('closing with zero cash keeps the count and note through retry', async ({ page }) => {
      const t = DICTIONARIES.pl;
      const date = '2026-12-05';
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      const till = {
        date,
        currency: 'PLN',
        expectedCashGrosze: 0,
        visitsCashGrosze: 0,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
        movements: [],
        close: null,
        unclosedDay: null,
      };
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const base = emptyReport(new URL(route.request().url()));
        return route.fulfill({
          json: { ...base, totals: { ...base.totals, completed: 1, visits: 1, paid: 1 } },
        });
      });
      await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
        route.fulfill({ json: till }),
      );
      const writes: Route[] = [];
      await page.route('**' + auditBase + '/reports/till-close', (route) => {
        writes.push(route);
      });
      await page.goto(app.url);
      await page.getByTestId('calendar-summary-action').click();
      const box = page.getByTestId('till');
      await page.getByRole('button', { name: t.day.tillClose, exact: true }).click();
      const counted = box.getByRole('textbox', {
        name: fill(t.day.tillCounted, { currency: 'zł' }),
      });
      const save = box.getByRole('button', { name: t.day.tillSave, exact: true });
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await save.click();
      await expect(counted).toHaveAccessibleDescription('! ' + t.day.tillInvalid);
      expect(writes).toHaveLength(0);
      await counted.fill('0,00');
      const note = box.getByRole('textbox', { name: t.day.tillNote });
      await note.fill('LO');
      for (const attempt of [0, 1]) {
        await save.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect.poll(() => writes.length).toBe(attempt + 1);
        const request = writes[attempt]!;
        expect(request.request().postDataJSON()).toEqual({
          date,
          countedCashGrosze: 0,
          note: 'LO',
          expectedClosedAt: null,
        });
        if (attempt === 0) {
          await request.abort('internetdisconnected');
          await expect(box.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
            t.offline.title,
          );
          await expect(counted).toHaveValue('0,00');
          await expect(note).toHaveValue('LO');
        } else {
          await request.fulfill({
            json: {
              ...till,
              close: {
                countedCashGrosze: 0,
                expectedCashGrosze: 0,
                differenceGrosze: 0,
                note: 'LO',
                closedByName: 'Anna',
                closedAt: date + 'T12:00:00Z',
                nonCashChecked: false,
              },
            },
          });
        }
      }
      await expect(box.getByTestId('till-closed').getByRole('status')).toContainText(
        t.day.tillClosed,
      );
      expect(writes).toHaveLength(2);
    });
  });
}
