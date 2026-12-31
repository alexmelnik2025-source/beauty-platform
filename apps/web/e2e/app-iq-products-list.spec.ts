import { expect, test, type Page } from '@playwright/test';
import type { Product } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

const t = DICTIONARIES.pl;
const p = t.products;
const productsUrl = '**' + auditBase + '/products';
const cardUrl = '**' + auditBase + '/shop/catalog/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

function product(i: number): Product {
  return {
    id: String(i),
    name: 'Szampon ' + String(i).padStart(3, '0'),
    active: true,
    priceGrosze: 2500,
    stockQuantity: 3,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: 'IQ-' + i,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: 'card-' + i,
  };
}

async function openShop(page: Page) {
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
}

test('540 linked products load by window and repeated local searches reuse their cards', async ({
  page,
}) => {
  const products = Array.from({ length: 540 }, (_, i) => product(i));
  products[1]!.active = false;
  const last = products[539]!;
  last.name += ' z odżywką do włosów kręconych';
  let reads = 0;
  const cards: string[] = [];
  await page.route(productsUrl, (route) => {
    reads++;
    return route.fulfill({ json: { products, sold30Days: [], reserved: [] } });
  });
  await page.route(cardUrl + '*', (route) => {
    const id = route.request().url().split('/').pop()!;
    cards.push(id);
    return route.fulfill({ json: { id, name: id, photoId: null } });
  });
  await openShop(page);
  await scaleAuditText(page, page.getByRole('heading', { name: t.shop.title }));
  const first = button(page, products[0]!.name);
  await expect(first).toBeVisible();
  expect(cards).not.toContain(last.catalogProductId);
  const search = page.getByRole('textbox', { name: p.search });
  await search.fill('missing');
  await expect(page.getByTestId('products-search-none')).toHaveText(p.searchNone);
  await expect(page.getByText(p.empty, { exact: true })).toHaveCount(0);
  await search.press('ControlOrMeta+a');
  await search.pressSequentially('iQ-539');
  const row = button(page, last.name);
  await expect(row).toBeVisible();
  await expectAuditTextFits(row.getByText(last.name, { exact: true }));
  for (const control of [search, row, page.getByRole('switch', { name: t.navigation.active })]) {
    const bounds = await control.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
  }
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await button(page, t.navigation.more).click();
  await expect(
    page.getByText(t.shop.card + ': ' + last.catalogProductId, { exact: true }),
  ).toBeVisible();
  await button(page, t.shop.back).click();
  await search.fill('');
  await expect(first).toBeVisible();
  await search.fill('szampon 539');
  await expect(row).toBeVisible();
  expect(reads).toBe(1);
  expect(cards).toContain(last.catalogProductId);
  expect(cards.length).toBeLessThan(100);
  expect(new Set(cards).size).toBe(cards.length);
});

test('retry after an offline inventory read distinguishes the empty catalogue from a search', async ({
  page,
}) => {
  let reads = 0;
  await page.route(productsUrl, (route) =>
    ++reads === 1
      ? route.abort('failed')
      : route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
  );
  await openShop(page);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await page.getByRole('tab', { name: t.navigation.products, exact: true }).click();
  await page
    .getByTestId('offline-banner')
    .getByRole('button', { name: t.offline.retry })
    .dblclick();
  await expect(page.getByRole('status').filter({ hasText: p.empty })).toBeVisible();
  await expect(page.getByText(t.loading, { exact: true })).toHaveCount(0);
  await expect(button(page, p.add)).toBeVisible();
  await expect(page.getByTestId('products-search-none')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: p.search })).toHaveCount(0);
  expect(reads).toBe(2);
});

for (const accepted of [false, true]) {
  const title = accepted
    ? 'a lost delivery response closes the form after the server confirms the new stock'
    : 'invalid quantity is linked to its field and a network retry preserves the delivery and query';
  test(title, async ({ page }) => {
    const wax = { ...product(3), catalogProductId: null };
    let reads = 0,
      writes = 0;
    await page.route(productsUrl, (route) =>
      ++reads === 3
        ? route.abort('failed')
        : route.fulfill({ json: { products: [wax], sold30Days: [], reserved: [] } }),
    );
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(productsUrl + '/' + wax.id + '/restock', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ quantity: 2 });
      if (++writes === 1) {
        if (accepted) wax.stockQuantity = (wax.stockQuantity ?? 0) + 2;
        return route.abort('failed');
      }
      await pending;
      wax.stockQuantity = (wax.stockQuantity ?? 0) + 2;
      await route.fulfill({ json: wax });
    });
    await openShop(page);
    const search = page.getByLabel(p.search);
    await search.fill('IQ-3');
    const row = button(page, wax.name);
    await row.click();
    const restock = fill(p.restockFor, { name: wax.name });
    await button(page, restock).click();
    const quantity = page.getByRole('textbox', { name: restock });
    await quantity.fill('0');
    await expect(quantity).toHaveAccessibleDescription('! ' + p.deliveryInvalid);
    const save = button(page, p.restockAdd);
    await expect(save).toBeDisabled();
    await quantity.fill('2');
    await save.click();
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
    await expect(quantity).toHaveValue('2');
    await button(page, t.shop.back).click();
    await expect(search).toHaveValue('IQ-3');
    await row.click();
    await expect(save).toBeDisabled();
    expect(writes).toBe(1);
    expect(reads).toBe(1);
    const verification = page.waitForResponse(productsUrl);
    await button(page, t.day.refresh).click();
    const response = await verification;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({
      products: [{ id: wax.id, stockQuantity: accepted ? 5 : 3 }],
    });
    if (accepted) {
      await expect(quantity).toHaveCount(0);
      await expect(row).toContainText(fill(t.shop.pieces, { n: '5' }));
      await button(page, t.shop.back).click();
      await expect(search).toHaveValue('IQ-3');
      await row.click();
      await expect.poll(() => writes).toBe(1);
      expect(reads).toBe(2);
      return;
    }
    await expect(save).toBeEnabled();
    await expect(quantity).toHaveValue('2');
    await button(page, t.shop.back).click();
    await expect(search).toHaveValue('IQ-3');
    await row.click();
    await expect.poll(() => writes).toBe(1);
    await save.evaluate((el) => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
    await expect.poll(() => writes).toBe(2);
    release();
    await expect.poll(() => reads).toBe(3);
    await page.getByTestId('offline-banner').getByRole('button', { name: t.offline.retry }).click();
    await expect(quantity).toHaveCount(0);
    await expect(row).toContainText(fill(t.shop.pieces, { n: '5' }));
    await button(page, t.shop.back).click();
    await expect(search).toHaveValue('IQ-3');
    await row.click();
    await expect.poll(() => writes).toBe(2);
    expect(reads).toBe(4);
  });
}

test('a failed linked card retries independently and keeps the selected product', async ({
  page,
}) => {
  const wax = product(1);
  let reads = 0,
    attempts = 0;
  await page.route(productsUrl, (route) => {
    reads++;
    return route.fulfill({ json: { products: [wax], sold30Days: [], reserved: [] } });
  });
  await page.route(cardUrl + wax.catalogProductId, (route) =>
    ++attempts === 1
      ? route.abort('failed')
      : route.fulfill({ json: { id: wax.catalogProductId, name: 'Karta IQ', photoId: null } }),
  );
  await openShop(page);
  const search = page.getByLabel(p.search);
  await search.fill('IQ-1');
  await button(page, wax.name).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await page.getByTestId('offline-banner').getByRole('button', { name: t.offline.retry }).click();
  await button(page, t.navigation.more).click();
  await expect(page.getByText(t.shop.card + ': Karta IQ', { exact: true })).toBeVisible();
  await button(page, t.shop.back).click();
  await expect(search).toHaveValue('IQ-1');
  expect(reads).toBe(1);
  expect(attempts).toBe(2);
});
