import { saleProductsWords } from '../../mobile-business/src/screens/saleProductsWords';
import { saleSheet } from './sale-sheet';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Product } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';
import { openStock } from './shop-screens';

const p = pl.products;
const productsPath = '**' + auditBase + '/products';
const wax: Product = {
  id: 'wax',
  name: 'Pomada do włosów',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 2,
  lowStock: false,
  lowStockAt: null,
  effectiveLowStockAt: null,
  purchasePriceGrosze: null,
  supplier: 'Studio',
  barcode: 'IC-002',
  catalogProductId: null,
  inSalonShop: true,
  inMarketplace: false,
};
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const named = (label: string, name = wax.name) => fill(label, { name });

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

async function openShop(page: Page, products: Product[]) {
  await page.route(productsPath, (route) => route.fulfill({ json: { products, sold30Days: [] } }));
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await scaleAuditText(page, button(page, wax.name).getByText(wax.name));
}

async function pressTwice(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

test('a filtered delivery preserves other suppliers’ quantities through a failed write and retry', async ({
  page,
}) => {
  const oil = { ...wax, id: 'oil', name: 'Olejek', supplier: 'Beta' };
  const products = [{ ...wax }, oil];
  const writes: unknown[] = [];
  await page.route(productsPath + '/delivery', async (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.abort('connectionreset');
    products[0]!.stockQuantity = 5;
    return route.fulfill({ json: { list: products, pieces: 3, products: 1 } });
  });
  await openShop(page, products);
  await openStock(page);
  await button(page, p.delivery).click();
  const card = page.getByTestId('delivery');
  const field = card.getByRole('textbox', { name: named(p.deliveryCame) });
  const held = card.getByRole('textbox', { name: named(p.deliveryCame, oil.name) });
  await held.fill('4');
  await button(card, 'Studio').click();
  for (const invalid of ['0', '-1', '1.5']) {
    await field.fill(invalid);
    await expect(field).toHaveAccessibleDescription('! ' + p.deliveryInvalid);
    await expect(button(card, fill(p.deliverySave, { n: '0' }))).toBeDisabled();
  }
  await expectAuditTextFits(card.getByRole('alert'));
  await field.fill('3');
  const save = button(card, fill(p.deliverySave, { n: '3' }));
  await pressTwice(save);
  await expect(field.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expect(field).toHaveValue('3');
  await save.click();
  await expect(page.getByTestId('delivery-done')).toHaveText(
    fill(p.deliveryDone, { pieces: '3', products: '1' }),
  );
  const payload = { items: [{ productId: wax.id, quantity: 3 }] };
  expect(writes).toEqual([payload, payload]);
  await button(page, p.delivery).click();
  await expect(held).toHaveValue('4');
  await expect(field).toHaveValue('');
});

test('a zero shelf count survives a failed save and has feedback at its field', async ({
  page,
}) => {
  const product = { ...wax };
  const writes: unknown[] = [];
  await page.route(productsPath + '/stocktake', (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.abort('connectionreset');
    product.stockQuantity = 0;
    return route.fulfill({
      json: { products: [product], changed: 1, extraPieces: 0, missingPieces: 2 },
    });
  });
  await openShop(page, [product]);
  await openStock(page);
  await button(page, p.stocktake).click();
  const card = page.getByRole('group', { name: p.stocktakeTitle });
  const field = card.getByRole('textbox', { name: named(p.stocktakeCount) });
  const save = button(card, p.stocktakeSave);
  for (const invalid of ['-2', '0.5']) {
    await field.fill(invalid);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
  }
  await field.fill('0');
  await pressTwice(save);
  await expect(field).toHaveValue('0');
  await expect(field.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expectAuditTextFits(page.getByTestId('offline-banner').getByRole('alert'));
  await field.fill('1');
  await expect(card.getByRole('alert')).toHaveCount(0);
  await field.fill('0');
  await save.click();
  await expect(page.getByTestId('stocktake-done')).toHaveText(
    fill(p.stocktakeDone, { changed: '1', missing: '2', extra: '0' }),
  );
  const payload = { counts: [{ productId: wax.id, quantity: 0, expectedQuantity: 2 }] };
  expect(writes).toEqual([payload, payload]);
});

test('catalogue search keeps the query for retry and product visibility follows the saved change', async ({
  page,
}) => {
  const product = { ...wax };
  const queries: string[] = [];
  await page.route('**' + auditBase + '/shop/catalog?*', (route) => {
    const query = new URL(route.request().url()).searchParams.get('q')!;
    queries.push(query);
    if (query === 'Olejek' && queries.filter((q) => q === query).length === 1)
      return route.abort('connectionreset');
    return route.fulfill({ json: { products: [] } });
  });
  const writes: unknown[] = [];
  await page.route(productsPath + '/wax', (route) => {
    const changes = route.request().postDataJSON();
    writes.push(changes);
    Object.assign(product, changes);
    return route.fulfill({ json: product });
  });
  await openShop(page, [product]);
  const row = button(page, product.name);
  await row.click();
  await button(page, pl.navigation.more).click();
  await button(page, pl.shop.pick).click();
  const query = page.getByRole('textbox', { name: pl.shop.search, exact: true });
  await expect(page.getByText(pl.shop.nothingFound)).toBeVisible();
  await query.fill('Olejek');
  await expect(query.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expect(query).toHaveValue('Olejek');
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(page.getByText(pl.shop.nothingFound)).toBeVisible();
  await expect(query).toHaveAccessibleDescription('');
  expect(queries).toEqual([wax.barcode, 'Olejek', 'Olejek']);
  const toggle = page.getByRole('switch', { name: simpleShopWords.pl.salon });
  await expect(toggle).toBeChecked();
  await expectAuditTextFits(page.getByText(simpleShopWords.pl.salon, { exact: true }));
  await pressTwice(toggle);
  await expect(toggle).not.toBeChecked();
  await expect(row).toContainText(p.hidden);
  expect(writes).toEqual([{ inSalonShop: false, inMarketplace: false }]);
});

test('a visit distinguishes a sold-out scan from a refused handover and removes cancelled reservations', async ({
  page,
}) => {
  const date = '2026-12-03';
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'completed',
    durationMinutes: 30,
    service: { id: 'svc', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'client', name: 'Ewa' },
    priceGrosze: 5000,
    tipGrosze: 0,
    paidAt: null,
  };
  const path = '**' + auditBase + '/appointments/visit';
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  await page.route('**' + auditBase + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route(path, (route) => route.fulfill({ json: visit }));
  const item = {
    id: 'reserved',
    name: wax.name,
    quantity: 2,
    totalGrosze: 5000,
    status: 'reserved',
  };
  await page.route(path + '/reservations', (route) =>
    route.fulfill({ json: { reservations: [item], toHandGrosze: 5000 } }),
  );
  const actions: string[] = [];
  await page.route(path + '/reservations/reserved/hand-over', (route) => {
    actions.push('hand-over');
    return route.fulfill({
      status: 409,
      json: { error: { code: 'OUT_OF_STOCK', message: 'Only 0 left' } },
    });
  });
  await page.route(path + '/reservations/reserved/cancel', (route) => {
    actions.push('cancel');
    return route.fulfill({
      json: { reservations: [{ ...item, status: 'cancelled' }], toHandGrosze: 0 },
    });
  });
  const saleWrites: unknown[] = [];
  await page.route(path + '/products', (route) => {
    if (route.request().method() === 'POST') saleWrites.push(route.request().postDataJSON());
    return route.fulfill({ json: { sales: [], totalGrosze: 0 } });
  });
  await page.route(productsPath, (route) =>
    route.fulfill({ json: { products: [{ ...wax, stockQuantity: 0 }], sold30Days: [] } }),
  );
  await page.goto(app.url);
  await page.getByRole('button', { name: /Ewa · Strzyżenie/ }).click();
  const hand = page.getByTestId('visit-to-hand');
  await scaleAuditText(page, hand.getByRole('heading', { name: p.toHandTitle }));
  const sales = page.getByTestId('visit-products');
  const picker = saleSheet(page);
  const checkout = visitCheckout(page);
  await checkout.openProducts();
  await button(sales, saleProductsWords.pl.add).click();
  await expect(picker.product(wax.name)).toBeDisabled();
  await expect(picker.product(wax.name)).toContainText(saleProductsWords.pl.none);
  const code = picker.search;
  await code.fill(' ic-002 ');
  await code.press('Enter');
  await expect(picker.sheet.getByRole('alert')).toHaveText(p.outOfStock);
  await expect(code).toHaveValue(' ic-002 ');
  await expectAuditTextFits(picker.sheet);
  await picker.close.click();
  await checkout.close.click();
  await button(hand, named(p.toHandGiveFor)).click();
  await pressTwice(button(page, pl.businessMenu.orders.confirmHand));
  await expect(hand.getByRole('alert')).toHaveAccessibleName(
    named(p.toHandGiveFor) + '. ' + p.outOfStock,
  );
  await expectAuditTextFits(hand.getByRole('alert'));
  await button(hand, named(p.toHandGiveFor)).click();
  await button(page, pl.businessMenu.orders.cancel).click();
  await expect(page.getByTestId('order-sheet').getByRole('alert')).toHaveText(pl.shipping.confirm);
  await button(page, pl.businessMenu.orders.cancel).click();
  await expect(hand).toHaveCount(0);
  expect(actions).toEqual(['hand-over', 'cancel']);
  expect(saleWrites).toEqual([]);
});
