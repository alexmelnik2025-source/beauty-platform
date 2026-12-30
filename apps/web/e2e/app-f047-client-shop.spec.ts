import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { pickupWords } from '../../mobile-client/src/screens/pickupWords';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { openClientTab } from './client-tabs';
import {
  cartSlot,
  cartTime,
  chooseCartSlot,
  mockEmptyBasket,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe('Shop at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 720 }, isMobile: true });
    test('refreshing pickup times clears a lost slot, but preserves it offline at 200%', async ({
      page,
    }) => {
      const salon = { slug: 'studio', name: 'Studio F' };
      const product = {
        id: 'sku',
        name: 'Serum',
        priceGrosze: 3500,
        category: 'hair_care',
        available: true,
      };
      const next = { time: '10:30', pickupAt: '2027-01-12T09:30:00.000Z' };
      const base = '**/v1/public/locations/studio';
      await recentMarketSalons(page, salon);
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'f047'));
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await mockEmptyBasket(page);
      await page.route('**/v1/client/me', (r) =>
        r.fulfill({ json: { email: 'client@example.test', locale: 'pl' } }),
      );
      await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
      await page.route('**/v1/client/appointments?*', (r) => r.fulfill({ json: { items: [] } }));
      await page.route(base + '/products', (r) => r.fulfill({ json: salonStock([product]) }));
      let slots: (typeof cartSlot)[] | undefined = [cartSlot];
      await page.route(base + '/shop/pickups', (r) =>
        slots
          ? r.fulfill({
              json: { timezone: 'Europe/Warsaw', days: [{ date: '2027-01-12', slots }] },
            })
          : r.abort('internetdisconnected'),
      );
      const orders: string[] = [];
      await page.route('**/v1/client/locations/studio/shop/pickups', (r) => {
        const { pickupAt } = r.request().postDataJSON();
        orders.push(pickupAt);
        return r.fulfill({
          json: {
            id: 'order047',
            pickupAt,
            pickupTimezone: 'Europe/Warsaw',
            currency: 'PLN',
            totalGrosze: product.priceGrosze,
            items: [{ ...product, quantity: 1 }],
          },
        });
      });
      await page.goto(app.url);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await openClientTab(page, 'market');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const cart = button(marketText.pl.cart + ', 1');
      const sheet = page.getByRole('dialog');
      await button(marketText.pl.add + ': Serum, ' + salon.name).click();
      await cart.click();
      await expect(sheet).toBeVisible();
      await page.goBack();
      await expect(sheet).toBeHidden();
      await cart.click();
      await button(cartText.pl.close).click();
      await expect(sheet).toBeHidden();
      await cart.click();
      await chooseCartSlot(page);
      const order = button(basketParts.pl.order);
      await expect(order).toBeEnabled();
      slots = undefined;
      await cartTime(page).click();
      await expect(sheet.getByText(t.error.network)).toBeVisible();
      await expect(cartTime(page)).toHaveAccessibleName(/10:15/);
      const retry = sheet.getByRole('button', { name: t.retry, exact: true });
      slots = [];
      await retry.click();
      await expect(sheet.getByText(pickupWords.pl.empty)).toBeVisible();
      await expect(button(basketParts.pl.chooseTime)).toBeDisabled();
      await expect(cartTime(page)).not.toHaveAccessibleName(/10:15/);
      slots = [next];
      await retry.click();
      await button(next.time).click();
      await expect(cartTime(page)).toHaveAccessibleName(/10:30/);
      await expect(order).toBeEnabled();
      await cartTime(page).click();
      await expect(button(next.time)).toBeVisible();
      await expect(cartTime(page)).toHaveAccessibleName(/10:30/);
      await cartTime(page).click();
      await order.click();
      await expect(sheet.getByRole('status')).toContainText(next.time);
      expect(orders).toEqual([next.pickupAt]);
      await button(marketText.pl.cart).click();
      await expect(page.getByRole('status').filter({ hasText: marketText.pl.empty })).toBeVisible();
    });
  });
}
