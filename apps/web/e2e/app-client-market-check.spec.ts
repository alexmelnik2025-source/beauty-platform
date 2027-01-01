import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { enlargeText } from './app-audit-client-fixture';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function expectFits(control: Locator, width: number) {
  await expect(control).toBeVisible();
  expect(
    await control.evaluate((el, width) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.left >= -1 &&
        rect.right <= width + 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        el.scrollHeight <= el.clientHeight + 1 &&
        document.documentElement.scrollWidth <= width
      );
    }, width),
  ).toBe(true);
}

for (const locale of ['pl', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    for (const width of [320, 390]) {
      test('Market filters, reset and basket at ' + width + 'px and 130%', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const words = marketWords[locale];
        const cart = locale === 'pl' ? 'Koszyk' : 'Корзина';
        const add = locale === 'pl' ? 'Dodaj do koszyka' : 'Добавить в корзину';
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.setViewportSize({ width, height: 844 });
        await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
        await recentMarketSalons(page, { slug: 'studio', name: 'Studio' });
        await page.route('**/v1/public/locations/studio/products', (route) =>
          route.fulfill({
            json: salonStock([
              {
                id: 'oil',
                name: 'Oil',
                brand: 'A',
                category: 'beard',
                priceGrosze: 1000,
                available: true,
              },
              {
                id: 'serum',
                name: 'Serum',
                brand: 'B',
                category: 'skin_care',
                priceGrosze: 2500,
                available: true,
              },
            ]),
          }),
        );
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
        await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
        const search = page.getByRole('searchbox', { name: t.shop.search });
        const category = button(t.shop.categories.beard);
        await expect(button(cart).getByText('0', { exact: true })).toHaveCount(0);
        const oil = button(add + ': Oil, Studio');
        const serum = button(add + ': Serum, Studio');
        await button(t.shop.all).click();
        for (const control of [search, button(words.brand), button(words.sort), button(cart)]) {
          await expectFits(control, width);
        }
        // A single salon is no choice.
        await expect(button(words.salon)).toHaveCount(0);
        await category.click();
        await expect(category).toHaveAttribute('aria-pressed', 'true');
        await expect(serum).toHaveCount(0);
        await expect(oil).toBeVisible();
        // The server answers a category with its own products only: one brand is no choice.
        await expect(button(words.brand)).toHaveCount(0);
        await category.click();
        await expect(serum).toBeVisible();
        await button(words.brand).click();
        await expect(button(words.brand)).toHaveAttribute('aria-expanded', 'true');
        await button(words.brand + ', B').click();
        await expect(button(words.brand + ', B')).toHaveAttribute('aria-expanded', 'false');
        await expect(oil).toHaveCount(0);
        await category.click();
        await expect(page.getByRole('status')).toHaveText(t.shop.noMatch);
        await expectFits(button(t.catalog.clearLanguages), width);
        await button(t.catalog.clearLanguages).click();
        await expect(category).toHaveAttribute('aria-pressed', 'false');
        await expect(serum).toBeVisible();
        await oil.click();
        await expectFits(button(cart + ', 1').getByText('1', { exact: true }), width);
        await button(cart + ', 1').click();
        await expect(page.getByRole('heading', { name: cart })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Oil,/ })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Serum,/ })).toHaveCount(0);
      });
    }
  });
}
