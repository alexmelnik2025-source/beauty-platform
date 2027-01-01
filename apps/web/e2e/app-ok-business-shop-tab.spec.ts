import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';
import { openCourier, openShopSettings, ordersHeading } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(`Polish shop at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('pickup comes first, settings open and filters follow the inventory', async ({ page }) => {
      await installAuditSession(page, 'owner');
      let mixed = false;
      const wax = {
        id: 'wax',
        name: 'Wosk',
        active: true,
        stockQuantity: 3,
        priceGrosze: 2500,
        supplier: null,
        barcode: null,
      };
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({
          json: {
            products: mixed ? [wax, { ...wax, id: 'gel', name: 'Żel', active: false }] : [wax],
            sold30Days: [],
            reserved: mixed ? [] : [{ productId: 'wax', quantity: 2 }],
          },
        }),
      );
      await page.route('**/shop/reservations?status=open', (route) =>
        route.fulfill({ json: { currency: 'PLN', orders: [], openCount: 2 } }),
      );
      await page.route('**/shop/orders', (route) => route.fulfill({ json: { orders: [] } }));
      await page.goto(app.url);
      const tab = (name: string) => page.getByRole('tab', { name, exact: true });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await tab('Sklep').click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const pickup = button('Wydaj · 2');
      await expectAuditTextFits(pickup);
      expect(
        (await pickup.boundingBox())!.y + (await pickup.boundingBox())!.height,
      ).toBeLessThanOrEqual((await button('Wosk').boundingBox())!.y);
      await expect(button(pl.shop.back)).toHaveCount(0);
      await expect(button('Wszystkie')).toHaveCount(0);
      const active = page.getByRole('switch', { name: 'Aktywne' });
      await expect(active).toHaveCount(0);
      await pickup.click();
      await expect(ordersHeading(page)).toBeVisible();
      mixed = true;
      await button(pl.shop.back).click();
      await expect(active).toBeVisible();
      await expect(button('Żel')).toBeVisible();
      await active.click();
      await expect(button('Żel')).toHaveCount(0);
      await expect(button('Wosk')).toBeVisible();
      await active.click();
      await expect(button('Żel')).toBeVisible();
      await openShopSettings(page);
      await openCourier(page);
      await expect(
        page.getByRole('switch', { name: pl.shipping.enable, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('textbox', { name: pl.businessMenu.reservationDays }),
      ).toHaveCount(0);
    });
  });
}
