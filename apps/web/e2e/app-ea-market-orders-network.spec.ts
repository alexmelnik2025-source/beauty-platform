import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import {
  cartSlot,
  chooseCartSlot,
  mockCartSchedule,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test('guest orders refresh independently and recover a lost cancellation', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    const salon = { slug: 'studio', name: 'Studio EA' };
    const base = '**/v1/public/locations/studio';
    const product = {
      id: 'sku',
      name: 'Serum',
      priceGrosze: 3500,
      available: true,
      category: 'hair_care',
    };
    const ticket = {
      pickupAt: cartSlot.pickupAt,
      pickupTimezone: 'Europe/Warsaw',
      currency: 'PLN',
      totalGrosze: 3500,
      items: [{ name: product.name, quantity: 1, unitPriceGrosze: 3500 }],
    };
    let created = 0,
      cancellations = 0;
    await recentMarketSalons(page, salon);
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route(base, (r) =>
      r.fulfill({ json: { ...salon, addressLine: 'Polna 2', city: 'Warszawa' } }),
    );
    await page.route(base + '/products', (r) => r.fulfill({ json: salonStock([product]) }));
    await page.route(base + '/shop/orders/code', (r) => r.fulfill({ json: {} }));
    await mockCartSchedule(page, salon.slug);
    await page.route(base + '/shop/pickups', (r) => {
      if (r.request().method() === 'GET') return r.fallback();
      const id = 'abcd000' + ++created;
      return r.fulfill({ json: { ...ticket, id, status: 'new', statusToken: id, editToken: id } });
    });
    await page.route('**/v1/public/shop/orders/abcd0001', (r) => r.abort());
    await page.route('**/v1/public/shop/orders/abcd0002', (r) =>
      r.fulfill({ json: { ...ticket, status: cancellations ? 'cancelled' : 'accepted' } }),
    );
    await page.route('**/v1/public/shop/pickups/abcd0002', (r) => {
      expect(r.request().postDataJSON()).toEqual({ status: 'cancelled' });
      cancellations++;
      return r.abort('connectionreset');
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(app.url);
    await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
    for (let i = 0; i < 2; i++) {
      await button(marketText.pl.add + ': Serum, Studio EA').click();
      await button(marketText.pl.cart + ', 1').click();
      await chooseCartSlot(page);
      await page
        .getByRole('textbox', { name: t.signIn.email, exact: true })
        .fill('jan@example.test');
      await button(t.signIn.sendCode).click();
      await page.getByRole('textbox', { name: t.signIn.code, exact: true }).fill('222222');
      await button(basketParts.pl.order).click();
      await expect(button(orderWords.pl.cancel)).toBeVisible();
      await button(i ? visitCopy.pl.ordersTab : cartText.pl.close).click();
    }
    await expect(button(t.retry)).toBeVisible();
    await expect(page.getByText(orderWords.pl.preparing, { exact: true })).toBeVisible();
    await page.getByText(orderWords.pl.ready, { exact: true }).click();
    await button(orderWords.pl.cancel).click();
    await button(orderWords.pl.confirm).click();
    await expect(page.getByText('Anulowane', { exact: true })).toBeVisible();
    await expect(button(orderWords.pl.cancel)).toHaveCount(0);
    expect(cancellations).toBe(1);

    // Reopen the app with no account. A failed status read must not lose the other receipt.
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('abcd000');
    await page.reload();
    await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
    await button(visitCopy.pl.ordersTab + ' (1)').click();
    await expect(page.getByText('Anulowane', { exact: true })).toBeVisible();
    await expect(page.getByText(orderWords.pl.preparing, { exact: true })).toBeVisible();
    expect(created).toBe(2);
    expect(cancellations).toBe(1);
  } finally {
    app.server.close();
  }
});
