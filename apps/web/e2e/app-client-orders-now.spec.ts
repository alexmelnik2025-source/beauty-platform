import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { openClientTab } from './client-tabs';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const w = orderWords.pl;
const item = (productId: string, name: string, unitPriceGrosze: number) => ({
  productId,
  name,
  quantity: 1,
  unitPriceGrosze,
  photoId: 'jar',
});
const base = {
  salonName: 'GESTALT BARBERSHOP',
  currency: 'PLN',
  carrier: null,
  trackingNumber: null,
  pickupTimezone: 'Europe/Warsaw',
};
const ready = {
  ...base,
  id: '7f4a91c2-0000-4000-8000-000000000001',
  status: 'accepted',
  createdAt: '2027-01-01T09:00:00.000Z',
  pickupAt: '2027-01-01T15:10:00.000Z',
  totalGrosze: 9000,
  items: [item('paste', 'Matowa Pasta', 9000)],
};
const cancelled = {
  ...base,
  id: '11111111-0000-4000-8000-000000000002',
  status: 'cancelled',
  createdAt: '2026-12-22T09:00:00.000Z',
  cancelledAt: '2026-12-24T09:00:00.000Z',
  pickupAt: '2026-12-25T09:00:00.000Z',
  totalGrosze: 10500,
  items: [item('lotion', 'Lotion po Goleniu', 10500)],
};
const collected = {
  ...base,
  id: '22222222-0000-4000-8000-000000000003',
  status: 'delivered',
  createdAt: '2026-12-18T09:00:00.000Z',
  deliveredAt: '2026-12-19T09:00:00.000Z',
  pickupAt: '2026-12-19T09:00:00.000Z',
  totalGrosze: 42000,
  items: [
    item('clay', 'Matowa Glinka', 12000),
    item('balm', 'Balsam do Brody', 14000),
    item('mask', 'Maseczka z Węglem', 16000),
  ],
};

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', timezoneId: 'America/New_York' });

async function openOrders(page: Page, width: number, orders: object[]) {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'orders-now'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'jan@example.test', locale: 'pl' } }),
  );
  for (const path of ['favorites', 'waitlist', 'appointments?*'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/public/photos/jar', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#fff"/><rect x="36" y="58" width="88" height="44" rx="8" fill="#333"/></svg>',
    }),
  );
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders } }));
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true }).click();
}

for (const width of [320, 390]) {
  test(
    'what to collect now comes first, then the history with photos at ' + width,
    async ({ page }) => {
      // The server lists by date: the finished orders may come first.
      await openOrders(page, width, [cancelled, ready, collected]);
      const now = page.getByRole('heading', { name: w.now, exact: true });
      const history = page.getByRole('heading', { name: w.history, exact: true });
      await expect(now).toBeVisible();
      const current = page.getByRole('button', { name: new RegExp('^' + w.collect) });
      // The salon's clock, not the phone's.
      await expect(current).toContainText('Dziś o 16:10');
      await expect(current).toContainText('GESTALT BARBERSHOP');
      await expect(current).toContainText('7F4A91C2');
      await expect(current).toContainText(/90\s*zł/);
      for (const step of [w.placed, w.ready, w.collected])
        await expect(current.getByText(step, { exact: true })).toBeVisible();
      // The name of a product is inside the order only.
      await expect(page.getByText('Matowa Pasta')).toHaveCount(0);

      const past = page.getByRole('button', { name: /^GESTALT BARBERSHOP, / });
      await expect(past).toHaveCount(2);
      await expect(past.first()).toContainText('24 grudnia 2026');
      await expect(past.first()).toContainText('1 produkt');
      await expect(past.first().getByText(t.shipping.cancelled, { exact: true })).toBeVisible();
      await expect(past.last()).toContainText('19 grudnia 2026');
      await expect(past.last()).toContainText('3 produkty');
      await expect(past.last().locator('img')).toHaveCount(3);
      const order = await Promise.all(
        [now, current, history, past.first(), past.last()].map(
          async (row) => (await row.boundingBox())!.y,
        ),
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
      await page.screenshot({
        path: 'e2e/screenshots/orders-now-' + width + '.png',
        fullPage: true,
      });

      await past.last().click();
      await expect(past).toHaveCount(0);
      await page.getByRole('button', { name: visitCopy.pl.ordersTab, exact: true }).click();
      await expect(past).toHaveCount(2);

      await enlargeText(now, width);
      await expect(current.getByText('7F4A91C2')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    },
  );
}

test('without an order to collect there is only the history', async ({ page }) => {
  await openOrders(page, 390, [cancelled, collected]);
  await expect(page.getByRole('heading', { name: w.history, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: w.now, exact: true })).toHaveCount(0);
});
