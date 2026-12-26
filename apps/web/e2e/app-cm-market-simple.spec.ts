import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { marketSummary, marketWords } from '../../mobile-client/src/screens/marketWords';
import { mockEmptyBasket, recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'ru', isMobile: true });

const t = DICTIONARIES.ru;
const words = marketWords.ru;
const orders = visitCopy.ru.ordersTab;
const brands = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Zeta'];
const products = brands.map((brand, i) => ({
  id: 'p' + i,
  name: 'Oil ' + i,
  brand,
  category: i % 2 ? 'beard' : 'styling',
  available: i !== 1,
  priceGrosze: 4000 + i * 500,
}));
const order = {
  id: 'order',
  status: 'accepted',
  code: 'ABCD1234',
  pickupAt: '2027-01-12T09:15:00.000Z',
  pickupTimezone: 'Europe/Warsaw',
  totalGrosze: 4000,
  currency: 'PLN',
  items: [{ name: 'Oil 0', quantity: 1, unitPriceGrosze: 4000 }],
  salon: { name: 'Studio', slug: 'studio' },
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await recentMarketSalons(page, { slug: 'studio', name: 'Studio' });
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/public/locations/studio/products', (r) =>
    r.fulfill({ json: salonStock(products) }),
  );
}
const enter = async (page: Page) => {
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Market', exact: true })).toBeVisible();
};

for (const width of [320, 390]) {
  test(
    'Market home shows products first and the list keeps its filters at ' + width,
    async ({ page }) => {
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const heart = (i: number) => button(words.save + ': Oil ' + i);
      await open(page, width);
      await enter(page);
      await expect(heart(0)).toBeVisible();
      await expect(page.getByText(marketSummary('ru', 9), { exact: true })).toBeVisible();
      for (const name of [t.salon.back, t.shop.more, words.sort, words.brand, words.filters])
        await expect(button(name)).toHaveCount(0);
      await expect(page.getByRole('button', { name: new RegExp('^' + orders) })).toHaveCount(0);
      // The only salon is not repeated on the cards, but a screen reader still says it.
      const at = fill(words.at, { salon: 'Studio' });
      await expect(page.getByText(at)).toHaveCount(0);
      await expect(page.getByRole('button', { name: new RegExp(at + '$') }).first()).toBeVisible();

      await button(t.shop.all).click();
      await expect(button(t.shop.backToShop)).toBeVisible();
      await expect(button(words.salon)).toHaveCount(0);
      await button(words.sort).click();
      await button(words.sort + ', ' + words.high).click();
      await expect(page.getByRole('button', { name: /^Oil/ }).first()).toHaveAccessibleName(
        /^Oil 8/,
      );
      await button(words.sort + ', ' + words.high).click();
      await button(words.sort + ', ' + words.defaultOrder).click();

      await button(words.filters).click();
      await expect(page.getByText(words.price, { exact: true })).toBeVisible();
      for (const name of [words.sort, words.brand, words.salon])
        await expect(button(name)).toHaveCount(0);
      await page.getByRole('switch', { name: words.available }).click();
      await page.getByRole('button', { name: /^Показать 8 / }).click();
      await expect(heart(1)).toHaveCount(0);
      const search = page.getByRole('searchbox', { name: t.shop.search });
      await search.fill('Oil 1');
      await expect(page.getByRole('status')).toHaveText(t.shop.noMatch);
      await button(words.available).click();
      await expect(heart(1)).toBeVisible();
      await search.fill('');

      await button(words.brand).click();
      await page.getByRole('searchbox', { name: words.findBrand }).fill('zet');
      await expect(button(words.brand + ', A')).toHaveCount(0);
      await button(words.brand + ', Zeta').click();
      await expect(heart(8)).toBeVisible();
      await expect(heart(0)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await button(t.shop.backToShop).click();
      await expect(page.getByRole('heading', { name: words.recommended })).toBeVisible();
      await expect(button(words.brand + ', Zeta')).toHaveCount(0);
    },
  );
}

test('one line opens the orders, where both tabs stay', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'cm-test'));
  await open(page, 320);
  await mockEmptyBasket(page);
  for (const path of ['favorites', 'appointments?*'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { id: 'client', email: 'client@example.test', locale: 'ru' } }),
  );
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [order] } }));
  await enter(page);
  await expect(page.getByRole('button', { name: /^Oil 0,/ })).toBeVisible();
  const row = page.getByRole('button', { name: orders + ' (1)', exact: true });
  await expect(row).toBeInViewport({ ratio: 1 });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await row.click();
  await expect(page.getByRole('tab', { name: orders + ' (1)', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Корзина', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
