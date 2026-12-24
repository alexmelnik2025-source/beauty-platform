import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test('Market reuses both types of orders until explicit refresh', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    let reads = 0;
    const order = {
      status: 'new',
      currency: 'PLN',
      totalGrosze: 3500,
      items: [{ name: 'Serum', quantity: 1, unitPriceGrosze: 3500 }],
    };
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ew'));
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/client/me', (r) =>
      r.fulfill({ json: { email: 'jan@example.test', locale: 'pl' } }),
    );
    for (const path of ['favorites', 'appointments?*'])
      await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
    await page.route('**/v1/client/shop/orders', (r) => {
      reads++;
      return r.fulfill({
        json: {
          orders: [
            {
              ...order,
              id: 'abcd1234',
              salonName: 'Studio EW',
              pickupAt: '2027-01-12T09:15:00Z',
              pickupTimezone: 'Europe/Warsaw',
              status: reads > 1 ? 'accepted' : 'new',
            },
            { ...order, id: 'abcd5678', salonName: 'Courier EW', street: 'Polna 2' },
          ],
        },
      });
    });
    await page.goto(app.url);
    const market = page.getByRole('tab', { name: t.navigation.market, exact: true });
    await market.click();
    const tab = page.getByRole('tab', { name: visitCopy.pl.ordersTab + ' (2)', exact: true });
    await tab.click();
    for (const name of [/^Studio EW,/, /^Courier EW,/]) {
      await page.getByRole('button', { name }).click();
      await expect(page.getByText('Serum × 1', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: '‹ ' + visitCopy.pl.ordersTab }).click();
    }
    await tab.click();
    await page.getByRole('button', { name: t.shop.backToShop }).click();
    await tab.click();
    await page.getByRole('tab', { name: t.navigation.home, exact: true }).click();
    await market.click();
    await tab.click();
    await expect(page.getByRole('button', { name: t.visits.refresh })).toBeEnabled();
    expect(reads).toBe(1);
    await page.getByRole('button', { name: t.visits.refresh }).click();
    await expect(page.getByText(orderWords.pl.ready, { exact: true })).toBeVisible();
    expect(reads).toBe(2);
  } finally {
    app.server.close();
  }
});
