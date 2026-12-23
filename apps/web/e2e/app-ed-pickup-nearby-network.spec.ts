import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { cartText } from '../../mobile-client/src/shop';
import { pickupWords } from '../../mobile-client/src/screens/pickupWords';
import { cartSlot, chooseCartSlot, recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

for (const width of [320, 390]) {
  test.describe('Pickup at ' + width, () => {
    test.use({ viewport: { width, height: 820 }, isMobile: true });
    test('lost receipt and changed time still yield one order at 130%', async ({ page }) => {
      const app = await serveApp('mobile-client');
      try {
        const salon = { slug: 'studio', name: 'Studio ED' };
        const product = {
          id: 'sku',
          name: 'Serum',
          priceGrosze: 3500,
          category: 'hair_care',
          available: true,
        };
        const next = { time: '10:30', pickupAt: '2027-01-12T09:30:00.000Z' };
        const base = '**/v1/public/locations/studio';
        const keys: string[] = [];
        let reads = 0;
        const orders: object[] = [];
        await recentMarketSalons(page, salon);
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ed'));
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        await page.route('**/v1/client/me', (r) =>
          r.fulfill({ json: { email: 'anna@example.org', locale: 'pl' } }),
        );
        await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/client/appointments?*', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/client/shop/orders', (r) =>
          r.fulfill({ json: { orders: keys.length && ++reads > 1 ? orders : [] } }),
        );
        await page.route(base + '/products', (r) => r.fulfill({ json: salonStock([product]) }));
        await page.route(base + '/shop/pickups', (r) =>
          r.fulfill({
            json: {
              timezone: 'Europe/Warsaw',
              days: [{ date: '2027-01-12', slots: [cartSlot, next] }],
            },
          }),
        );
        await page.route('**/v1/client/locations/studio/shop/pickups', (r) => {
          const key = r.request().headers()['idempotency-key']!;
          const { pickupAt } = r.request().postDataJSON();
          expect(pickupAt).toBe(keys.length ? next.pickupAt : cartSlot.pickupAt);
          if (!keys.includes(key))
            orders.push({
              id: 'abcd1234',
              status: 'new',
              createdAt: new Date().toISOString(),
              pickupAt,
              pickupTimezone: 'Europe/Warsaw',
              salonSlug: salon.slug,
              salonName: salon.name,
              currency: 'PLN',
              totalGrosze: 3500,
              paymentMethod: 'at_salon',
              items: [
                { productId: product.id, name: product.name, unitPriceGrosze: 3500, quantity: 1 },
              ],
            });
          keys.push(key);
          return keys.length === 1
            ? r.abort('connectionreset')
            : r.fulfill({ status: 422, json: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } } });
        });
        await page.goto(app.url);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
        await button('Dodaj do koszyka: Serum, Studio ED').click();
        await button('Koszyk, 1').click();
        await chooseCartSlot(page, cartText.pl.when);
        const submit = button(pickupWords.pl.submit);
        await submit.click();
        const alert = page.getByRole('dialog').getByRole('alert');
        await expect(alert).toContainText(t.error.network);
        await button(cartText.pl.when).click();
        await button(next.time).click();
        await submit.click();
        await expect(alert).toContainText(t.error.generic);
        await submit.click();
        await expect(page.getByText('ABCD 1234', { exact: true })).toBeVisible();
        expect(keys[0]).toBeTruthy();
        expect(keys).toEqual([keys[0], keys[0]]);
        expect(orders).toHaveLength(1);
      } finally {
        app.server.close();
      }
    });
  });
}
