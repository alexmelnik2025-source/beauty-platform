import { expect, test } from '@playwright/test';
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
test.use({ locale: 'ru', isMobile: true });

for (const width of [320, 390]) {
  test('Market keeps search through a failure and retry at ' + width, async ({ page }) => {
    const t = DICTIONARIES.ru,
      words = marketWords.ru;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.setViewportSize({ width, height: 720 });
    await recentMarketSalons(
      page,
      { slug: 'first', name: 'First' },
      { slug: 'second', name: 'Second' },
    );
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    let offline = false;
    for (const [slug, name] of [
      ['first', 'Oil'],
      ['second', 'Mask'],
    ] as const) {
      await page.route('**/v1/public/locations/' + slug + '/products', (r) =>
        slug === 'second' && offline
          ? r.abort('failed')
          : r.fulfill({
              json: salonStock([
                {
                  id: slug,
                  name,
                  brand: 'A',
                  category: 'hair_care',
                  priceGrosze: 2500,
                  available: true,
                },
              ]),
            }),
      );
    }
    await page.goto(app.url);
    await page.getByRole('tab', { name: t.navigation.market, exact: true }).click();
    await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
    const search = page.getByRole('searchbox', { name: t.shop.search });
    const oil = button(words.save + ': Oil');
    await expect(oil).toBeVisible();
    offline = true;
    await search.fill('Mask');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByText(t.shop.noMatch)).toHaveCount(0);
    offline = false;
    await button(t.retry).click();
    await expect(button(words.save + ': Mask')).toBeVisible();
    await expect(search).toHaveValue('Mask');
    await expect(oil).toHaveCount(0);
    await expect(button(t.retry)).toHaveCount(0);
    await search.fill('missing');
    await expect(page.getByRole('status')).toHaveText(t.shop.noMatch);
    await button(t.catalog.clearLanguages).click();
    await expect(search).toHaveValue('');
    await expect(oil).toBeVisible();
    await expect(button(words.save + ': Mask')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
