import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const path = '**' + auditBase + '/products';
for (const width of [320, 390]) {
  test(`recover stocktake and delivery without duplicate writes at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await installAuditSession(page, 'owner');
    const wax = {
      id: 'wax',
      name: 'Wosk',
      active: true,
      stockQuantity: 3,
      priceGrosze: 2500,
      supplier: null,
      lowStockAt: null,
      lowStock: false,
      barcode: null,
      purchasePriceGrosze: null,
      catalogProductId: null,
    };
    const oil = { ...wax, id: 'oil', name: 'Olejek' };
    let counts = 0,
      deliveries = 0;
    await page.route(path, (r) => r.fulfill({ json: { products: [wax, oil], sold30Days: [] } }));
    await page.route(path + '/stocktake', (r) => {
      counts++;
      expect(r.request().postDataJSON().counts).toEqual([
        { productId: 'wax', quantity: 5, expectedQuantity: 3 },
      ]);
      wax.stockQuantity = 5;
      return r.abort('connectionreset');
    });
    await page.route(path + '/delivery', (r) => {
      deliveries++;
      if (deliveries === 1)
        return r.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid',
              details: [{ path: 'items.1.quantity', message: 'Invalid' }],
            },
          },
        });
      expect(r.request().postDataJSON().items).toEqual([{ productId: 'wax', quantity: 2 }]);
      wax.stockQuantity += 2;
      return r.abort('connectionreset');
    });
    await page.route(path + '/wax/stock-history', (r) =>
      r.fulfill({ json: { movements: [{ kind: 'delivery', change: 2, quantityAfter: 7 }] } }),
    );
    await page.goto(url());
    await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
    await openStock(page);
    const toggle = page.getByRole('button', { name: pl.products.stocktake, exact: true });
    await toggle.click();
    const card = page.getByTestId('stocktake');
    const field = card.getByLabel('Na półce — Wosk');
    const save = card.getByRole('button', { name: pl.products.stocktakeSave });
    await field.fill('005');
    await toggle.click();
    await page.route(path, (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
    await toggle.click();
    await card.getByRole('button', { name: pl.retry }).click();
    await expect(field).toHaveValue('005');
    await save.click();
    await expect(card.getByRole('alert')).toBeVisible();
    await save.click();
    await expect(page.getByTestId('stocktake-done')).toBeVisible();
    expect(counts).toBe(1);
    await toggle.click();
    await expect(field).toHaveValue('5');
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: pl.products.delivery, exact: true }).click();
    const delivery = page.getByTestId('delivery');
    const pieces = delivery.getByLabel('Przyszło — Wosk');
    const other = delivery.getByLabel('Przyszło — Olejek');
    const receive = delivery.getByRole('button', { name: /Przyjmij dostawę \(/ });
    await pieces.fill('2');
    await other.fill('1');
    await receive.click();
    await expect(other).toHaveAttribute('aria-invalid', 'true');
    await expect(pieces).not.toHaveAttribute('aria-invalid', 'true');
    await other.clear();
    await receive.click();
    await expect(delivery.getByRole('alert')).toContainText(pl.offline.title);
    await other.fill('4');
    await delivery.getByRole('button', { name: pl.day.refresh }).click();
    await expect(page.getByTestId('delivery-done')).toBeVisible();
    await page.getByRole('button', { name: pl.products.delivery, exact: true }).click();
    await expect(pieces).toHaveValue('');
    await expect(other).toHaveValue('4');
    expect(deliveries).toBe(2);
  });
}
