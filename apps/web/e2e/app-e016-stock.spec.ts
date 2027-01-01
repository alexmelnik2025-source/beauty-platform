import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const path = '**' + auditBase + '/products';
const p = pl.products;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

async function open(page: Page, action: string) {
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await openStock(page);
  await page.getByRole('button', { name: action, exact: true }).click();
}

async function setup(page: Page) {
  await installAuditSession(page, 'owner');
  const wax = {
    id: 'wax',
    name: 'Wosk',
    stockQuantity: 3,
    active: true,
    supplier: null,
    lowStock: false,
    priceGrosze: 2500,
  };
  const oil = { ...wax, id: 'oil', name: 'Olejek' };
  await page.route(path, (r) => r.fulfill({ json: { products: [wax, oil], sold30Days: [] } }));
  return { wax, oil };
}

test('delivery survives restart and a pending retry with the same key', async ({ page }) => {
  const { wax, oil } = await setup(page);
  const keys: string[] = [];
  await page.route(path + '/wax/stock-history', (r) => r.fulfill({ json: { movements: [] } }));
  await page.route(path + '/delivery', (r) => {
    keys.push(r.request().headers()['idempotency-key'] ?? '');
    if (keys.length === 1) return r.abort('connectionreset');
    if (keys.length === 2)
      return r.fulfill({
        status: 409,
        json: { error: { code: 'REQUEST_IN_PROGRESS', message: 'Pending' } },
      });
    wax.stockQuantity += 2;
    if (keys.length === 4) return r.abort('connectionreset');
    return r.fulfill({ json: { list: [wax, oil], pieces: 2, products: 1 } });
  });
  await open(page, p.delivery);
  const card = page.getByTestId('delivery');
  const field = card.getByLabel('Przyszło — Wosk');
  const save = card.getByRole('button', { name: /Przyjmij dostawę \(/ });
  await field.fill('0');
  await expect(save).toBeDisabled();
  await field.fill('2');
  await save.click();
  await expect(card.getByRole('alert')).toBeVisible();
  await open(page, p.delivery);
  await expect(field).toHaveValue('2');
  await save.click();
  await expect(card.getByRole('alert')).toBeVisible();
  await save.click();
  await expect(page.getByTestId('delivery-done')).toBeVisible();
  expect(keys[0]).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
  expect(keys).toEqual([keys[0], keys[0], keys[0]]);

  // The next identical receipt is a new action. Here the response is lost after the write.
  await page.route(path + '/wax/stock-history', (r) =>
    r.fulfill({ json: { movements: [{ kind: 'delivery', change: 2, quantityAfter: 7 }] } }),
  );
  await page.getByRole('button', { name: p.delivery, exact: true }).click();
  await field.fill('2');
  await save.click();
  await expect(card.getByRole('alert')).toBeVisible();
  await save.click();
  await expect(page.getByTestId('delivery-done')).toBeVisible();
  expect(keys).toHaveLength(4);
  expect(keys[3]).toBeTruthy();
  expect(keys[3]).not.toBe(keys[0]);
  expect(wax.stockQuantity).toBe(7);
});

test('stocktake protects zero and marks only items sold during submission', async ({ page }) => {
  const { wax } = await setup(page);
  const keys: string[] = [];
  await page.route(path + '/stocktake', (r) => {
    keys.push(r.request().headers()['idempotency-key'] ?? '');
    if (keys.length === 1) return r.abort('connectionreset');
    wax.stockQuantity = 2;
    return r.fulfill({
      status: 409,
      json: {
        error: {
          code: 'STOCK_CHANGED',
          message: 'Changed',
          changedProducts: [{ productId: 'wax', expectedQuantity: 3, currentQuantity: 2 }],
        },
      },
    });
  });
  await open(page, p.stocktake);
  const card = page.getByTestId('stocktake');
  const field = card.getByLabel('Na półce — Wosk');
  const other = card.getByLabel('Na półce — Olejek');
  const save = card.getByRole('button', { name: p.stocktakeSave });
  await other.fill('4');
  await field.clear();
  await expect(save).toBeDisabled();
  await field.fill('100001');
  await expect(save).toBeDisabled();
  await field.fill('0');
  await save.click();
  await expect(card.getByRole('alert')).toBeVisible();
  const request = page.waitForRequest((r) => r.url().endsWith('/stocktake'));
  await save.click();
  expect((await request).postDataJSON().counts).toEqual([
    { productId: 'wax', quantity: 0, expectedQuantity: 3 },
    { productId: 'oil', quantity: 4, expectedQuantity: 3 },
  ]);
  expect(keys[0]).toBeTruthy();
  expect((await request).headers()['idempotency-key']).toBe(keys[0]);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(other).not.toHaveAttribute('aria-invalid', 'true');
  await expect(other).toHaveValue('4');
  await expect(save).toBeDisabled();
  await field.fill('1');
  await expect(save).toBeEnabled();
});

test('a sale while the count draft is closed must not become its new baseline', async ({
  page,
}) => {
  const { wax } = await setup(page);
  await open(page, p.stocktake);
  const card = page.getByTestId('stocktake');
  const field = card.getByLabel('Na półce — Wosk');
  await field.fill('7');
  wax.stockQuantity = 2;
  await open(page, p.stocktake);
  await expect(field).toHaveValue('7');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
});

test('interrupted receipt keeps its suggested quantity after a repeated barcode search', async ({
  page,
}) => {
  const { wax } = await setup(page);
  const barcode = '5901234567893';
  Object.assign(wax, { barcode, stockQuantity: 0, effectiveLowStockAt: 1 });
  const requests: string[] = [];
  await page.route(path + '/wax/stock-history', (r) => r.fulfill({ json: { movements: [] } }));
  await page.route(path + '/delivery', async (r) => {
    requests.push(r.request().headers()['idempotency-key'] ?? '');
    if (requests.length === 1) {
      await page.waitForEvent('framenavigated');
      return r.abort();
    }
    wax.stockQuantity = 2;
    return r.fulfill({ json: { list: [wax], pieces: 2, products: 1 } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  const search = page.getByTestId('products-search');
  for (let i = 0; i < 2; i++) {
    await search.clear();
    await search.fill(barcode);
    await expect(page.getByRole('button', { name: 'Wosk', exact: true })).toHaveCount(1);
  }
  await openStock(page);
  await page.getByRole('button', { name: p.delivery, exact: true }).click();
  const card = page.getByTestId('delivery');
  const field = card.getByLabel('Przyszło — Wosk');
  const save = card.getByRole('button', { name: /Przyjmij dostawę \(/ });
  await expect(field).toHaveValue('2');
  await save.click();
  await expect.poll(() => requests.length).toBe(1);
  Object.assign(wax, { effectiveLowStockAt: 5 });
  await open(page, p.delivery);
  await expect(field).toHaveValue('2');
  await save.click();
  await expect(page.getByTestId('delivery-done')).toBeVisible();
  expect(requests[0]).toBeTruthy();
  expect(requests).toEqual([requests[0], requests[0]]);
});
