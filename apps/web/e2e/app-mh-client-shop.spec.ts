import { openClientTab } from './client-tabs';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { recentMarketSalons, salonStock } from './market-fixture';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ isMobile: true, hasTouch: true });

const statuses = ['new', 'accepted', 'shipped', 'delivered', 'cancelled'] as const;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}
async function account(page: Page, locale: string) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'mh-test'));
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { id: 'mh', email: 'mh@example.test', locale } }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 0, salons: 0, spent: [], firstVisitAt: null } }),
  );
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) => r.fulfill({ json: { items: [] } }));
}
const salon = { name: 'Salon MH', slug: 'mh' };
const serum = { id: 'serum', name: 'Serum MH', available: true, priceGrosze: 2500 };
for (const width of [320, 1280]) {
  test('Polish shop and parcel retry at ' + width, async ({ page }) => {
    const t = DICTIONARIES.pl;
    await page.setViewportSize({ width, height: 844 });
    await account(page, 'pl');
    let reads = 0;
    await page.route('**/v1/client/shop/orders', (r) => {
      if (++reads === 1) return r.abort('connectionreset');
      const orders =
        reads === 2
          ? []
          : statuses.map((status) => ({
              id: status,
              status,
              carrier: 'dpd',
              trackingNumber: 'MH/25',
              totalGrosze: 2500,
              currency: 'PLN',
              items: [{ name: serum.name, quantity: 1 }],
            }));
      return r.fulfill({ json: { orders } });
    });
    await recentMarketSalons(page, salon);
    let readsOfStock = 0;
    let offline = false;
    await page.route('**/v1/public/locations/mh/products', (r) => {
      readsOfStock++;
      if (offline) return r.abort('connectionreset');
      return r.fulfill({
        json: salonStock(
          readsOfStock === 1
            ? []
            : [serum, { ...serum, id: 'sold', name: 'Serum Zero', available: false }],
        ),
      });
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    const orders = page.getByRole('tab', { name: 'Zamówienia', exact: true });
    await expect(orders).toBeVisible();
    const heading = page.getByRole('heading', { name: t.visits.title, exact: true });
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
    await target(orders);
    await orders.click();
    await expect(page.getByRole('alert')).toHaveText(t.error.network);
    await button(page, t.retry).click();
    await expect(page.getByRole('status').filter({ hasText: t.shipping.empty })).toBeVisible();
    await button(page, t.visits.refresh).click();
    for (const status of statuses)
      await expect(
        page.getByRole('button', { name: new RegExp('(^|, )' + t.shipping[status] + ', ') }),
      ).toHaveCount(1);
    await expect(page.getByRole('heading', { name: orderWords.pl.now, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: orderWords.pl.history })).toBeVisible();
    const track = button(page, t.shipping.tracking + ': MH/25');
    await target(track);
    const urls: string[] = [];
    await page.exposeFunction('recordTracking', (url: string) => urls.push(url));
    await page.evaluate(() => {
      let first = true;
      window.open = (url) => {
        void Reflect.get(window, 'recordTracking')(String(url));
        if (first) {
          first = false;
          throw new Error('Cannot open tracking');
        }
        return null;
      };
    });
    await track.click();
    // The link did not open: that is not a lost connection.
    await expect(page.getByRole('alert')).toHaveText(t.error.generic);
    await button(page, t.retry + ': MH/25').click();
    await expect(track).toBeVisible();
    await expect
      .poll(() => urls)
      .toEqual(Array(2).fill('https://tracktrace.dpd.com.pl/parcelDetails?p1=MH%2F25'));
    expect(reads).toBe(3);
    await openClientTab(page, 'market');
    await expect(page.getByRole('status')).toHaveText(t.shop.empty);
    await openClientTab(page, 'home');
    await openClientTab(page, 'market');
    const field = page.getByLabel(t.shop.search, { exact: true });
    offline = true;
    await field.fill('serum');
    await expect(page.getByRole('alert')).toHaveText(t.error.network);
    offline = false;
    const before = readsOfStock;
    await button(page, t.retry).evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    const sold = page.getByRole('button', { name: /^Serum Zero, .*Chwilowo brak$/ });
    await expect(sold).toBeVisible();
    await expect(field).toHaveValue('serum');
    expect(readsOfStock).toBe(before + 1);
    await sold.click();
    await expect(page.getByRole('status')).toHaveText(t.shop.soldOut);
    await button(page, t.shop.backToShop).click();
    await page.getByRole('button', { name: /^Serum MH,/ }).click();
    await expect(page.getByRole('heading', { name: serum.name })).toBeVisible();
    await target(button(page, 'Odbiór w punkcie'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
for (const locale of ['en', 'uk', 'ru'] as const) {
  test('localized empty shop and orders in ' + locale, async ({ page }) => {
    const t = DICTIONARIES[locale];
    await account(page, locale);
    await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await page.getByRole('tab', { name: visitCopy[locale].ordersTab, exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: t.shipping.empty })).toBeVisible();
    await page.route('**/v1/public/shop/products*', (r) =>
      r.fulfill({ json: { products: [], page: 1, pageSize: 24, total: 0 } }),
    );
    await openClientTab(page, 'market');
    await expect(page.getByRole('status')).toHaveText(t.shop.empty);
  });
}
