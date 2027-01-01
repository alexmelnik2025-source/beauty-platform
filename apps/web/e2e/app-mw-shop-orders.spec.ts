import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, scaleAuditText } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';
import { ordersHeading } from './shop-screens';

test.use({ viewport: { width: 320, height: 840 }, isMobile: true });
test('retrying pickup orders preserves the open shipping form', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await installAuditSession(page, 'owner');
    let shippingReads = 0;
    let pickupReads = 0;
    await page.route('**' + auditBase + '/shop/orders', (route) => {
      shippingReads++;
      return route.fulfill({
        json: {
          orders: [
            {
              id: 'parcel',
              status: 'accepted',
              name: 'Anna',
              items: [{ name: 'Pomada', quantity: 1 }],
              totalGrosze: 2500,
              currency: 'PLN',
            },
          ],
        },
      });
    });
    await page.route('**' + auditBase + '/shop/reservations?*', (route) =>
      ++pickupReads === 1
        ? route.abort('failed')
        : route.fulfill({ json: { orders: [], currency: 'PLN' } }),
    );
    await page.goto(app.url);
    await openBusinessMenu(page, pl.businessMenu.orders.title);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await scaleAuditText(page, ordersHeading(page));
    await page.getByRole('group', { name: /Anna/ }).getByRole('button').click();
    await button(pl.shipping.ship).click();
    const tracking = page.getByLabel(pl.shipping.tracking);
    await button(pl.shipping.ship).click();
    await button('DPD').click();
    await expect(tracking).toHaveAccessibleDescription('! ' + pl.shipping.missingTracking);
    await tracking.fill('MW-123');
    await button(pl.offline.retry).evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect.poll(() => pickupReads).toBe(2);
    await expect(tracking).toHaveValue('MW-123');
    await expect(button('DPD')).toHaveAttribute('aria-pressed', 'true');
    expect(shippingReads).toBe(1);
  } finally {
    app.server.close();
  }
});
