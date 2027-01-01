import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { backInShop, openStock } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

const product = {
  id: 'wax',
  name: 'Wax',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 2,
  lowStockAt: 3,
  effectiveLowStockAt: 3,
  lowStock: true,
  purchasePriceGrosze: 1000,
  supplier: 'Studio',
  barcode: null,
  inSalonShop: true,
  inMarketplace: false,
  catalogProductId: null,
};

for (const language of ['pl', 'en'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${language}, ${width}px`, () => {
      test.use({ locale: language, viewport: { width, height: 844 }, isMobile: true });
      test('receive, write off and count stock in the catalogue', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const t = DICTIONARIES[language];
        const p = t.products;
        const wax = { ...product };
        const other = { ...product, id: 'gel', name: 'Gel', stockQuantity: 10, lowStock: false };
        const list = () => ({ products: [wax, other], sold30Days: [] });
        const base = '**' + auditBase + '/products';
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const atWax = (label: string) => fill(label, { name: wax.name });
        const updateStock = (quantity: number) => {
          wax.stockQuantity = quantity;
          wax.lowStock = quantity <= wax.lowStockAt;
        };
        await page.route(base, (route) => route.fulfill({ json: list() }));
        await page.route(base + '/wax/restock', (route) => {
          expect(route.request().postDataJSON()).toEqual({ quantity: 3 });
          updateStock(wax.stockQuantity + 3);
          return route.fulfill({ json: wax });
        });
        await page.route(base + '/wax/write-off', (route) => {
          expect(route.request().postDataJSON()).toEqual({ quantity: 1, note: 'Tester' });
          updateStock(wax.stockQuantity - 1);
          return route.fulfill({ json: wax });
        });
        await page.route(base + '/wax/stock-history', (route) =>
          route.fulfill({
            json: {
              movements: [
                {
                  id: 'entry',
                  date: '2026-12-03',
                  time: '10:30',
                  kind: 'write_off',
                  change: -1,
                  quantityAfter: 4,
                  byName: 'Anna',
                  note: 'Tester',
                },
              ],
            },
          }),
        );
        await page.route(base + '/stocktake', (route) => {
          expect(route.request().postDataJSON()).toEqual({
            counts: [{ productId: wax.id, quantity: 8, expectedQuantity: 4 }],
          });
          updateStock(8);
          return route.fulfill({
            json: { ...list(), changed: 1, extraPieces: 4, missingPieces: 0 },
          });
        });
        let savedEdit: unknown;
        await page.route(base + '/wax', (route) => {
          savedEdit = route.request().postDataJSON();
          wax.name = 'Wax XL';
          return route.fulfill({ json: wax });
        });

        await page.goto(app.url);
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await openStock(page);
        await button(p.toOrderFilter).click();
        await expect(page.getByTestId('products-to-order')).toContainText('Studio');
        await expect(page.getByTestId('products-to-order')).not.toContainText(other.name);
        await backInShop(page);
        await backInShop(page);
        await button(wax.name).click();
        await button(atWax(p.restockFor)).click();
        await page.getByRole('textbox', { name: atWax(p.restockFor) }).fill('3');
        await button(p.restockAdd).click();
        await button(t.shop.back).click();
        await openStock(page);
        await button(p.toOrderFilter).click();
        await expect(page.getByText(p.nothingToOrder, { exact: true })).toBeVisible();
        await backInShop(page);
        await backInShop(page);
        await expect(button(other.name)).toBeVisible();
        await button(wax.name).click();
        await button(atWax(p.writeOffFor)).click();
        await page.getByRole('textbox', { name: atWax(p.writeOffFor) }).fill('1');
        await page.getByLabel(p.writeOffNote).fill('Tester');
        await button(p.writeOffAdd).click();
        await button(atWax(p.historyFor)).click();
        await expect(page.getByTestId('stock-history')).toContainText(
          fill(p.historyRow, { change: '-1', after: '4' }) + ' · Anna · Tester',
        );
        await button(t.shop.back).click();
        await openStock(page);
        await button(p.stocktake).click();
        await page.getByLabel(atWax(p.stocktakeCount)).fill('8');
        await button(p.stocktakeSave).click();
        await expect(page.getByTestId('stocktake-done')).toBeVisible();
        await backInShop(page);
        await backInShop(page);
        await button(wax.name).click();
        await button(atWax(p.changeFor)).click();
        await page.getByLabel(p.name, { exact: true }).fill('Wax XL');
        await expect(page.getByLabel(p.stockIn)).toHaveValue('8');
        await button(p.save).click();
        await expect(button('Wax XL')).toContainText(fill(t.shop.pieces, { n: '8' }));
        expect(savedEdit).toHaveProperty('name', 'Wax XL');
        expect(savedEdit).not.toHaveProperty('stockQuantity');
      });
    });
  }
}

test('More exports the filtered stock and the last 30 salon days of history', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-02T23:30:00Z'));
  const t = DICTIONARIES.pl;
  const p = t.products;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({ json: { products: [product], sold30Days: [] } }),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await openStock(page);
  await button(p.moreStockActions).click();
  await button(p.supplierCsv + ': Studio').click();
  await button(p.csvToOrder).click();
  for (const [label, path, query] of [
    [p.stockCsv, '/products/export.csv', { locale: 'pl', supplier: 'Studio', toOrder: 'true' }],
    [
      t.reports.stockHistoryCsv + ' · ' + t.reports.last30,
      '/reports/stock-history-csv',
      { locale: 'pl', from: '2026-11-04', to: '2026-12-03' },
    ],
  ] as const) {
    await page.route('**' + auditBase + path + '?*', (route) => {
      expect(Object.fromEntries(new URL(route.request().url()).searchParams)).toEqual(query);
      return route.fulfill({
        headers: {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="export.csv"',
        },
        body: 'Wax;2',
      });
    });
    const [download] = await Promise.all([page.waitForEvent('download'), button(label).click()]);
    expect(download.suggestedFilename()).toBe('export.csv');
  }
});

test('a specialist granted manageShop can use product operations with their existing grants', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { manageShop: true });
  const t = DICTIONARIES.pl;
  const p = t.products;
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({ json: { products: [product], sold30Days: [] } }),
  );
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(button(t.navigation.inventory)).toHaveCount(0);
  await expect(button(t.navigation.products)).toHaveCount(0);
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  await openStock(page);
  await button(p.delivery).click();
  await expect(
    page.getByTestId('delivery').getByLabel(fill(p.deliveryCame, { name: product.name })),
  ).toHaveValue('2');
  await button(p.moreStockActions).click();
  await expect(button(p.stockCsv)).toBeVisible();
  await expect(button(p.importSettings)).toHaveCount(0);
  await expect(button(t.reports.stockHistoryCsv + ' · ' + t.reports.last30)).toHaveCount(0);
});
