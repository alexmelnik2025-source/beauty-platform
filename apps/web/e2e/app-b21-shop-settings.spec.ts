import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openCourier, openShopSettings, openStock } from './shop-screens';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

test('retrying a shipping edit keeps the other employee’s new rate and note', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const location = {
    version: 1,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
    shippingPriceGrosze: 1000,
    freeShippingFromGrosze: 5000,
    shippingNote: 'A',
  };
  const writes: unknown[] = [];
  await page.route('**' + auditBase, (route) => {
    if (route.request().method() === 'PATCH') {
      writes.push(route.request().postDataJSON());
      if (writes.length === 1) {
        Object.assign(location, { version: 2, shippingPriceGrosze: 1800, shippingNote: 'B' });
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Conflict' } },
        });
      }
      Object.assign(location, route.request().postDataJSON(), { version: 3 });
    }
    return route.fulfill({ json: location });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await openShopSettings(page);
  await openCourier(page);
  const price = page.getByRole('textbox', { name: /Cena dostawy/ });
  const threshold = page.getByRole('textbox', { name: /Darmowa dostawa od/ });
  const save = page.getByRole('button', { name: pl.shipping.save });
  await expect(price).toHaveValue('10');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await threshold.fill('75,50');
  const refresh = page.waitForResponse(
    (r) => r.url().endsWith(auditBase) && r.request().method() === 'GET',
  );
  await save.click();
  await refresh;
  await expect(save).toBeEnabled();
  await expect(threshold).toHaveValue('75,50');
  await expect(price).toHaveValue('18');
  await save.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({
    version: 2,
    shippingPriceGrosze: 1800,
    freeShippingFromGrosze: 7550,
    shippingNote: 'B',
  });
  await expect(page.getByText(pl.salon.saved, { exact: true })).toBeVisible();
  await expect(threshold).toHaveValue('75,50');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('an unconfirmed suggested delivery can be cancelled after an intervening sale', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const path = '**' + auditBase + '/products';
  const product = {
    id: 'wax',
    name: 'Wosk',
    active: true,
    stockQuantity: 1,
    lowStock: true,
    effectiveLowStockAt: 1,
    priceGrosze: 2500,
    supplier: null,
  };
  await page.route(path, (r) => r.fulfill({ json: { products: [product], sold30Days: [] } }));
  let writes = 0;
  await page.route(path + '/delivery', (r) => {
    writes++;
    product.stockQuantity = 0;
    return r.abort('connectionreset');
  });
  await page.route(path + '/wax/stock-history', (r) =>
    r.fulfill({ json: { movements: [{ kind: 'sale', change: -1, quantityAfter: 0 }] } }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await openStock(page);
  await page.getByRole('button', { name: pl.products.delivery, exact: true }).click();
  const card = page.getByTestId('delivery');
  const receive = card.getByRole('button', { name: /Przyjmij dostawę \(/ });
  await expect(card.getByLabel('Przyszło — Wosk')).toHaveValue('1');
  await receive.click();
  const refresh = card.getByRole('button', { name: pl.day.refresh });
  await refresh.click();
  await expect(card.getByRole('alert')).toContainText(pl.clients.bonus.changed);
  await expect(receive).toBeDisabled();
  await card.getByRole('button', { name: pl.products.cancel }).click();
  await expect(refresh).toBeHidden();
  await expect(receive).toBeEnabled();
  expect(writes).toBe(1);
});
