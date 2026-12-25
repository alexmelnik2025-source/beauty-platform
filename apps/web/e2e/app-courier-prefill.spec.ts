import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

const person = {
  id: 'ewa',
  locale: 'pl',
  email: 'ewa@example.com',
  name: 'Ewa',
  phone: '+48600100200',
};
const collected = {
  id: '4f0c1d2e-0000-4000-8000-000000000001',
  status: 'delivered',
  name: '#4F0C1D2E',
  phone: null,
  street: null,
  postalCode: null,
  city: null,
  pickupAt: '2026-12-20T10:00:00Z',
  createdAt: '2026-12-19T10:00:00Z',
  currency: 'PLN',
  totalGrosze: 4500,
  items: [],
};
const sent = {
  ...collected,
  id: '5a0c1d2e-0000-4000-8000-000000000002',
  pickupAt: undefined,
  name: 'Ewa Nowak',
  phone: '+48600100300',
  street: 'Polna 2',
  postalCode: '00-002',
  city: 'Kraków',
};

for (const { title, orders, form } of [
  {
    title: 'the last courier order, not a later pickup',
    orders: [collected, sent, { ...sent, id: 'older', street: 'Stara 1' }],
    form: ['Ewa Nowak', '+48600100300', 'Polna 2', '00-002', 'Kraków'],
  },
  {
    title: 'the account when there were only pickups',
    orders: [collected],
    form: ['Ewa', '+48600100200', '', '', ''],
  },
]) {
  test(`the courier form starts from ${title}`, async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ewa'));
      const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await reply('**/v1/client/me', person);
      await reply('**/v1/client/me/contact', person);
      await reply('**/v1/client/shop/orders', { orders });
      const salon = '**/v1/public/locations/studio';
      await reply(salon, {
        name: 'Studio',
        slug: 'studio',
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
        products: [{ id: 'sku', name: 'Serum', priceGrosze: 4500, available: true }],
      });
      await page.goto(app.url + '/pl/b/studio');
      await page.getByRole('button', { name: t.shop.title, exact: true }).click();
      await page.getByRole('button', { name: /^Serum/ }).click();
      await page.getByRole('button', { name: /Dostawa kurierem/ }).click();
      const labels = [
        t.book.name,
        t.book.phone,
        t.shipping.street,
        t.shipping.postalCode,
        t.shipping.city,
      ];
      for (const [i, name] of labels.entries())
        await expect(page.getByRole('textbox', { name, exact: true })).toHaveValue(form[i]!);
    } finally {
      app.server.close();
    }
  });
}
