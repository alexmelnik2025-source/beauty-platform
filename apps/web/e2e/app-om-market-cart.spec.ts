import { pickupWords } from '../../mobile-client/src/screens/pickupWords';
import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import {
  cartSlot,
  chooseCartSlot,
  mockCartSchedule,
  salonStock,
  recentMarketSalons,
} from './market-fixture';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-client/src/locales/pl';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
for (const width of [320, 390]) {
  for (const upcoming of [true, false]) {
    test(`basket pickup with ${upcoming ? 'upcoming' : 'completed'} visit at ${width}px`, async ({
      page,
    }) => {
      const salon = { slug: 'salon-om', name: 'Salon OM', addressLine: 'Prosta', city: 'Warszawa' };
      const product = {
        id: 'mask',
        name: 'Maska OM',
        priceGrosze: 10000,
        category: 'hair_care',
        available: true,
      };
      const visit = {
        id: 'visit',
        salon,
        status: upcoming ? 'confirmed' : 'completed',
        timezone: 'Europe/Warsaw',
        start: upcoming ? '2099-12-10T09:00:00Z' : '2020-12-10T09:00:00Z',
        date: upcoming ? '2099-12-10' : '2020-12-10',
        time: '10:00',
        service: { name: 'Cięcie', priceGrosze: 10000, durationMinutes: 30 },
        staff: { displayName: 'Ola' },
        currency: 'PLN',
      };
      await page.setViewportSize({ width, height: 844 });
      // The synthetic session belongs only to these fixtures. Unrelated startup reads
      // must not reach the live API and sign the test client out with a 401.
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await recentMarketSalons(page, salon);
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'om'));
      await page.route('**/v1/client/me', (r) =>
        r.fulfill({ json: { email: 'om@example.test', locale: 'pl' } }),
      );
      await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
      await page.route('**/v1/client/appointments?scope=*', (r) =>
        r.fulfill({
          json: {
            items: r
              .request()
              .url()
              .endsWith(upcoming ? 'upcoming' : 'past')
              ? [visit]
              : [],
          },
        }),
      );
      await page.route('**/v1/public/locations/salon-om/products', (r) =>
        r.fulfill({ json: salonStock([product]) }),
      );
      await page.route('**/v1/client/appointments/visit/products/used', (r) =>
        r.fulfill({ json: { products: [product] } }),
      );
      let writes = 0;
      await mockCartSchedule(page, salon.slug);
      const visits: string[] = [];
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().includes('/appointments/')) visits.push(req.url());
      });
      await page.route('**/v1/client/locations/salon-om/shop/pickups', (r) => {
        expect(r.request().method()).toBe('POST');
        expect(r.request().postDataJSON()).toEqual({
          locale: 'pl',
          pickupAt: cartSlot.pickupAt,
          items: [{ productId: product.id, quantity: 1 }],
        });
        writes++;
        return r.fulfill({
          json: {
            id: 'om-order',
            pickupAt: cartSlot.pickupAt,
            pickupTimezone: 'Europe/Warsaw',
            items: [{ ...product, quantity: 1 }],
            currency: 'PLN',
            totalGrosze: 10000,
          },
        });
      });
      await page.goto(app.url);
      await page.getByRole('tab', { name: 'Market', exact: true }).click();
      await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
      await expect(
        page.getByRole('button', { name: pl.shop.categories.hair_care, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: pl.shop.categories.beard, exact: true }),
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Dodaj do koszyka: Maska OM, Salon OM' }).click();
      await page.getByRole('button', { name: 'Koszyk, 1' }).click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByLabel('Liczba produktów: 1')).toHaveText('1');
      await expect(sheet.getByText('Razem', { exact: true }).locator('..')).toContainText('100 zł');
      await expect(sheet.getByText('Płatność na miejscu')).toBeVisible();
      await expect(
        sheet.getByRole('button', { name: /Dodaj do wizyty|Odłóż do odbioru|Zapisz się/ }),
      ).toHaveCount(0);
      await chooseCartSlot(page, 'Kiedy odbiorę');
      await sheet.getByRole('button', { name: pickupWords.pl.submit }).click();
      await expect(sheet.getByRole('status')).toContainText('10:15 (±15 min)');
      expect(visits).toEqual([]);
      expect(writes).toBe(1);
      await page.getByRole('button', { name: 'Koszyk', exact: true }).click();
      await expect(page.getByText('Koszyk jest pusty')).toBeVisible();
    });
  }
}
