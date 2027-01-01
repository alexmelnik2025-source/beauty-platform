import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { expect, test } from '@playwright/test';
import type { Product } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { backInShop, openStock } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const base = '**' + auditBase + '/products';
const formPath = '**' + auditBase + '/shop/catalog/form';
const settings = { drafts: [], marketVerified: false, shipping: false };
const name = 'Odżywka do włosów';
const t = DICTIONARIES.pl;
const p = t.products;

for (const width of [320, 1280]) {
  test.describe('PL ' + width, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true });
    test('owner creates, edits, receives, counts and publishes a product', async ({ page }) => {
      await installAuditSession(page, 'owner');
      let products: Product[] = [];
      const list = () => ({ products, reserved: [], sold30Days: [] });
      const writes: unknown[] = [];
      await page.route(base, (route) => route.fulfill({ json: list() }));
      await page.route(formPath, (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: settings });
        const body = route.request().postDataJSON();
        writes.push(body);
        products = [
          {
            id: 'one',
            active: true,
            lowStock: false,
            inMarketplace: false,
            catalogProductId: null,
            ...body,
          },
        ];
        return route.fulfill({ json: { status: 'active', ids: ['one'] } });
      });
      await page.route(base + '/one', (route) => {
        const body = route.request().postDataJSON();
        writes.push(body);
        Object.assign(products[0]!, body);
        return route.fulfill({ json: products[0] });
      });
      await page.route(base + '/delivery', (route) => {
        const body = route.request().postDataJSON();
        writes.push(body);
        expect(body).toEqual({ items: [{ productId: 'one', quantity: 4 }] });
        products[0]!.stockQuantity = 4;
        return route.fulfill({ json: { list: products, pieces: 4, products: 1 } });
      });
      let attempts = 0;
      await page.route(base + '/stocktake', (route) => {
        expect(route.request().postDataJSON()).toEqual({
          counts: [{ productId: 'one', quantity: 3, expectedQuantity: 4 }],
        });
        if (++attempts === 1) return route.abort('failed');
        products[0]!.stockQuantity = 3;
        return route.fulfill({ json: { ...list(), changed: 1, missingPieces: 1, extraPieces: 0 } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      const heading = page.getByRole('heading', { name: t.shop.title, exact: true });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const initialSize = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(initialSize * 1.3, 1);
      await expect(page.getByTestId('products')).toHaveCount(1);
      await expect(page.getByRole('tab', { name: 'Magazyn', exact: true })).toHaveCount(0);
      await expect(page.getByText(p.empty, { exact: true })).toBeVisible();
      await button(p.add).click();
      const w = formWords.pl;
      await field(w.name).fill(name);
      await button(w.next).click();
      const newPrice = field(w.price);
      const newStock = field(w.stock);
      await newPrice.fill('12,345');
      await expect(newPrice).toHaveAccessibleDescription('! ' + p.priceInvalid);
      await newPrice.fill('');
      await expect(button(w.save)).toBeDisabled();
      await newPrice.fill('0');
      await newStock.fill('1,5');
      await expect(newStock).toHaveAccessibleDescription('! ' + p.stockInvalid);
      await newStock.fill('');
      await page.getByRole('switch', { name: w.track, exact: true }).click();
      await page.getByRole('switch', { name: w.salon, exact: true }).click();
      await button(w.save).click();
      await expect(button(name)).toBeVisible();
      expect(writes).toEqual([
        expect.objectContaining({ name, priceGrosze: 0, stockQuantity: null }),
      ]);
      const search = field(p.search);
      await search.fill('brak');
      await expect(page.getByTestId('products-search-none')).toHaveText(p.searchNone);
      await search.fill('ŻYW');
      await button(name).click();
      await button(fill(p.changeFor, { name })).click();
      const price = field(fill(p.priceIn, { currency: 'zł' }));
      const stock = field(p.stockIn);
      await price.fill('');
      await expect(price).toHaveAccessibleDescription('! ' + p.priceInvalid);
      await expect(button(p.save)).toBeDisabled();
      await price.fill('12,39');
      await stock.fill('0');
      await button(p.save).click();
      await expect(button(name)).toBeVisible();
      expect(writes[1]).toMatchObject({ priceGrosze: 1239, stockQuantity: 0 });
      await button(t.shop.back).click();
      await openStock(page);
      await button(p.delivery).click();
      await field(fill(p.deliveryCame, { name })).fill('4');
      await button(fill(p.deliverySave, { n: '4' })).click();
      await expect(page.getByTestId('delivery-done')).toBeVisible();
      await button(p.stocktake).click();
      const count = field(fill(p.stocktakeCount, { name }));
      await expect(count).toHaveValue('4');
      await count.fill('3');
      const save = button(p.stocktakeSave);
      for (const control of [count, save]) {
        const bounds = await control.boundingBox();
        expect(bounds?.width).toBeGreaterThanOrEqual(44);
        expect(bounds?.height).toBeGreaterThanOrEqual(44);
      }
      await save.click();
      await expect(count.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
        t.offline.title,
      );
      await expect(count).toHaveValue('3');
      await save.evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await expect(page.getByTestId('stocktake-done')).toBeVisible();
      expect(attempts).toBe(2);
      await backInShop(page);
      await backInShop(page);
      await search.fill('ŻYW');
      await button(name).click();
      const toggle = page.getByRole('switch', { name: simpleShopWords.pl.salon });
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(toggle).toBeChecked();
      await button(t.shop.back).click();
      expect(writes.at(-1)).toEqual({ inSalonShop: true });
      await expect(search).toHaveValue('ŻYW');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('staff with manageShop sees the translated catalogue and form', async ({ page }) => {
      await installAuditSession(page, 'staff', { manageShop: true });
      await page.route(base, (route) =>
        route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
      );
      await page.route(formPath, (route) => route.fulfill({ json: settings }));
      const d = DICTIONARIES[locale];
      await page.goto(app.url);
      await page.getByRole('tab', { name: d.shop.open, exact: true }).click();
      await expect(page.getByText(d.products.empty, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: d.products.add, exact: true }).click();
      await expect(
        page.getByRole('textbox', { name: formWords[locale].name, exact: true }),
      ).toBeVisible();
      expect(await page.getByTestId('products').ariaSnapshot()).not.toMatch(
        /\b(?:products|shop|navigation)\.\w+/,
      );
    });
  });
}

test('staff without manageShop has no catalogue entry or inventory read', async ({ page }) => {
  await installAuditSession(page, 'staff');
  let reads = 0;
  await page.route(base, (route) => {
    reads++;
    return route.fulfill({ json: { products: [], sold30Days: [] } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(page.getByRole('tab', { name: t.shop.open, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: t.businessMenu.shop, exact: true })).toHaveCount(0);
  expect(reads).toBe(0);
});
