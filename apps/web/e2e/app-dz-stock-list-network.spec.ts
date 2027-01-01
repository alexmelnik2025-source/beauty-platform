import { expect, test } from '@playwright/test';
import { fill, DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openStock } from './shop-screens';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('verify a lost write-off without repeating it and retry a stalled stock CSV', async ({
  page,
}) => {
  await page.clock.install();
  await installAuditSession(page, 'owner');
  const t = DICTIONARIES.pl;
  const p = t.products;
  const base = '**' + auditBase + '/products';
  const product = {
    id: 'wax',
    name: 'Wosk',
    active: true,
    priceGrosze: 2500,
    stockQuantity: 5,
    lowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: null,
  };
  let writes = 0,
    exports = 0;
  await page.route(base, (route) =>
    route.fulfill({ json: { products: [product], sold30Days: [], reserved: [] } }),
  );
  await page.route(base + '/wax/write-off', (route) => {
    writes++;
    product.stockQuantity -= route.request().postDataJSON().quantity;
    return route.abort('failed');
  });
  await page.route(base + '/export.csv?*', (route) => {
    if (++exports === 1) return;
    return route.fulfill({ contentType: 'text/csv', body: 'Wosk,3' });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(product.name).click();
  const label = fill(p.writeOffFor, { name: product.name });
  await button(label).click();
  await page.getByRole('textbox', { name: label }).fill('2');
  await button(p.writeOffAdd).click();
  await expect(page.getByRole('alert').filter({ hasText: t.vouchers.check })).toBeVisible();
  await expect(button(p.writeOffAdd)).toBeDisabled();
  await button(t.day.refresh).click();
  await expect(button(product.name)).toContainText(fill(t.shop.pieces, { n: '3' }));
  await expect(button(p.writeOffAdd)).toHaveCount(0);
  expect(writes).toBe(1);
  await button(t.shop.back).click();
  await openStock(page);
  await button(p.moreStockActions).click();
  await button(p.stockCsv).click();
  await expect.poll(() => exports).toBe(1);
  await page.clock.fastForward(31000);
  await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const download = page.waitForEvent('download');
  await button(p.stockCsv).click();
  expect((await download).suggestedFilename()).toBe('stock.csv');
  expect(exports).toBe(2);
});
