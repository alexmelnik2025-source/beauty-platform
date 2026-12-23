import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL' });
for (const width of [320, 390]) {
  test(`delivery survives missing history and a lost order response at ${width}px`, async ({
    page,
  }) => {
    const app = await serveApp('mobile-client');
    try {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ec'));
      const salon = '**/v1/public/locations/ec';
      const person = {
        id: 'ec',
        locale: 'pl',
        email: 'ec@example.test',
        name: 'Anna',
        phone: '600100200',
      };
      const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await reply('**/v1/client/me', person);
      await reply('**/v1/client/me/contact', person);
      await reply(salon, {
        name: 'Studio EC',
        slug: 'ec',
        addressLine: 'Polna 2',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2026-12-23', intervals: [] },
        openingHours: [],
        services: [],
        staff: [],
      });
      await reply(salon + '/products', {
        currency: 'PLN',
        fulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1500,
        products: [{ id: 'sku', name: 'Serum EC', priceGrosze: 4500, available: true }],
      });
      const orders: object[] = [];
      let failedReads = 0;
      await page.route('**/v1/client/shop/orders', (r) => {
        if (orders.length) return r.fulfill({ json: { orders } });
        failedReads++;
        return r.abort();
      });
      await page.route('**/v1/client/locations/ec/shop/orders', (r) => {
        orders.push({
          ...r.request().postDataJSON(),
          id: 'order',
          paymentMethod: 'cod',
          createdAt: new Date().toISOString(),
          currency: 'PLN',
          totalGrosze: 6000,
        });
        return r.abort();
      });
      await page.goto(app.url + '/pl/b/ec');
      const button = (name: string | RegExp) =>
        page.getByRole('button', { name, exact: typeof name === 'string' });
      await button(t.shop.title).click();
      await button(/^Serum EC/).click();
      const courier = button(/Dostawa kurierem/);
      await enlargeText(courier.getByText(/Dostawa kurierem/), width);
      await courier.click();
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await expect(field(t.book.name)).toHaveValue(person.name);
      expect(failedReads).toBeGreaterThan(0);
      await expect(field(t.shipping.street)).toHaveValue('');
      await field(t.shipping.street).fill('Polna 2');
      await field(t.shipping.postalCode).fill('00-001');
      await field(t.shipping.city).fill('Warszawa');
      await button(t.shipping.submit).click();
      await button(t.retry).click();
      await expect(page.getByRole('heading', { name: t.shipping.done })).toBeVisible();
      expect(orders).toHaveLength(1);
    } finally {
      app.server.close();
    }
  });
}
