import { expect, test } from '@playwright/test';
import { uk } from '../lib/i18n/uk';
import { ru } from '../lib/i18n/ru';

for (const [locale, t] of Object.entries({ uk, ru })) {
  test(`/${locale}/app/shop names the local products section when a write-off exceeds stock`, async ({
    page,
  }) => {
    const base = '/v1/organizations/org/locations/a';
    const responses: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'mock' },
      '/v1/me': { user: { id: 'u', name: 'Alex' }, organizations: [{ id: 'org' }] },
      '/v1/organizations/org/locations': [
        { id: 'a', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' },
      ],
      '/v1/organizations/org/permissions': {
        me: { role: 'owner', access: 'owner', permissions: {} },
      },
      [base + '/products']: {
        products: [
          {
            id: 'p',
            name: 'Gel',
            active: true,
            priceGrosze: 1000,
            purchasePriceGrosze: null,
            stockQuantity: 1,
            lowStockAt: null,
            supplier: null,
            barcode: null,
            compareAtPriceGrosze: null,
          },
        ],
        reserved: [],
        sold30Days: [],
      },
      [base + '/shop/reservations']: { openCount: 0 },
      [base + '/shop/orders']: { orders: [] },
    };
    await page.route('**/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === base + '/products/p/write-off')
        return route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
      return route.fulfill({ json: responses[path] ?? {} });
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/' + locale + '/app/shop');
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    await page.getByTestId('shop-product-p').locator('.shop-row').click();
    await page.getByRole('button', { name: t.products.writeOff, exact: true }).click();
    const form = page.getByTestId('stock-write-off');
    await form.getByLabel(t.products.writeOffQuantity + ' — Gel').fill('2');
    await form.getByRole('button').click();
    const error = form.getByRole('alert');
    await expect(error).toBeVisible();
    await expect(error).toContainText('«' + t.nav.products + '»');
  });
}
