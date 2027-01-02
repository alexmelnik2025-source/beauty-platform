import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockMarketSalon, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const salon = { slug: 'paused', name: 'Studio Jasna' };
// A paused shop answers with its products, none of which can be bought.
const products = Array.from({ length: 2 }, (_, i) => ({
  id: 'p' + i,
  name: 'Pasta ' + i,
  brand: 'Forma',
  category: 'styling',
  available: false,
  priceGrosze: 9000,
  photoId: null,
}));
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', viewport: { width: 320, height: 800 } });

test('a salon with a paused shop offers nothing to buy and shows no error', async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockMarketSalon(page, salon);
  await page.route('**/v1/public/locations/paused/products', (r) =>
    r.fulfill({
      json: { ...salonStock(products), fulfillment: ['pickup_at_salon', 'shipping'] },
    }),
  );
  await page.goto(app.url + '/pl/b/' + salon.slug);
  await page.getByRole('tab', { name: t.shop.title, exact: true }).click();
  const card = page.getByRole('button', { name: /^Pasta 0,.*Chwilowo brak$/ });
  await expect(card).toBeInViewport();
  await card.click();
  await expect(page.getByRole('heading', { name: 'Pasta 0' })).toBeVisible();
  await expect(page.getByRole('status').getByText(t.shop.soldOut)).toBeVisible();
  await expect(page.getByRole('button', { name: t.shop.bookAndPickUp })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /[Kk]urier/ })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: t.salon.back, exact: true }).first().click();
  await expect(card).toBeInViewport();
});
