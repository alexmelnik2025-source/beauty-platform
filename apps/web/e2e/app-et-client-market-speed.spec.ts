import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl-PL', isMobile: true });

for (const width of [320, 390]) {
  test(
    'Market reads the shop once, again only for a category or a search at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const words = marketWords.pl;
      const heart = (name: string) => button(words.save + ': ' + name);
      await recentMarketSalons(page, { slug: 'studio', name: 'Studio' });
      const products = ['Serum', 'Mask', 'Oil', 'Gel', 'Foam', 'Cream', 'Balm', 'Spray'].map(
        (name, i) => ({
          id: String(i),
          name,
          category: i === 2 ? 'beard' : 'hair_care',
          available: i !== 1,
          priceGrosze: 2500,
        }),
      );
      const requests: string[] = [];
      await page.route('**/v1/**', (r) => {
        const { pathname, search } = new URL(r.request().url());
        // Answered by the fixture from the salon's own list.
        if (pathname.endsWith('/shop/products')) requests.push(search);
        else if (pathname.endsWith('/products')) {
          return r.fulfill({ json: salonStock(products) });
        }
        return r.fulfill({ status: 404, json: {} });
      });
      let releaseAddress!: () => void;
      const address = new Promise<void>((resolve) => {
        releaseAddress = resolve;
      });
      await page.route('**/v1/public/locations/studio*', async (route) => {
        await address;
        await route.fulfill({ json: { addressLine: 'Polna 2', city: 'Warszawa' } });
      });
      await page.goto(app.url);
      await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
      await expect(heart('Serum')).toBeVisible();
      const first = '?cursor=start&pageSize=24';
      const stock = [first];
      expect(requests).toEqual(stock);
      await button(pl.shop.all).click();
      await expect(button(pl.shop.more)).toHaveCount(0);
      await heart('Spray').scrollIntoViewIfNeeded();
      for (const { name } of products) await expect(heart(name)).toHaveCount(1);
      expect(requests).toEqual(stock);
      await button(pl.shop.categories.hair_care).click();
      await expect(heart('Oil')).toHaveCount(0);
      await expect(heart('Mask')).toBeVisible();
      stock.push(first + '&category=hair_care');
      expect(requests).toEqual(stock);
      await button(words.filters).click();
      await page.getByRole('switch', { name: words.available }).click();
      await page.getByRole('button', { name: /^Pokaż 6 / }).click();
      await expect(heart('Mask')).toHaveCount(0);
      // The server filters the whole catalogue, not the phone its loaded part.
      stock.push(first + '&category=hair_care&available=true');
      await expect.poll(() => requests).toEqual(stock);
      const search = page.getByRole('searchbox', { name: pl.shop.search });
      await search.pressSequentially('Serum');
      await expect(search).toHaveValue('Serum');
      await expect(heart('Serum')).toBeVisible();
      await expect(heart('Gel')).toHaveCount(0);
      // One request for the whole word, not one for every letter.
      stock.push(first + '&q=Serum&category=hair_care&available=true');
      expect(requests).toEqual(stock);
      await page.getByRole('button', { name: /^Serum,/ }).click();
      const title = page.getByRole('heading', { name: 'Serum', exact: true });
      try {
        await expect(title).toBeVisible();
      } finally {
        releaseAddress();
      }
      await expect(page.getByText('Polna 2, Warszawa')).toBeVisible();
      await expect(title).toBeVisible();
      expect(requests).toEqual(stock);
    },
  );
}
