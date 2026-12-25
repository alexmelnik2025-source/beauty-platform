import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test(`Market shows two salon columns and a pickup basket at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const salons = [
      { slug: 'nm-one', name: 'Salon A' },
      { slug: 'nm-two', name: 'Salon B' },
    ];
    await recentMarketSalons(page, ...salons);
    const reads: string[] = [];
    const globalReads: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/public/shop/products')) globalReads.push(req.url());
    });
    for (const [i, salon] of salons.entries()) {
      await page.route('**/v1/public/locations/' + salon.slug + '/products', (r) => {
        reads.push(salon.slug);
        return r.fulfill({
          json: salonStock([
            {
              id: 'nm-' + i,
              name: i ? 'Szampon' : 'Serum',
              priceGrosze: 1900,
              photoId: 'nm-photo',
              available: true,
              category: i ? 'hair_care' : 'skin_care',
            },
          ]),
        });
      });
    }
    await page.route('**/v1/public/photos/nm-photo', (r) =>
      r.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32"/></svg>',
      }),
    );
    await page.route('**/v1/public/shop/products?*', (route) =>
      route.fulfill({ json: { products: [] } }),
    );
    await page.goto(app.url);
    await expect(page.getByRole('tab', { name: pl.navigation.market })).toBeVisible();
    expect(globalReads).toEqual([]);
    await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
    const heading = page.getByRole('heading', { name: 'Market', exact: true });
    await expect(heading).toBeVisible();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await expect(page.getByText('2 produkty · odbiór w punkcie')).toBeVisible();
    const serum = page.getByRole('button', { name: /^Serum,/ });
    const shampoo = page.getByRole('button', { name: /^Szampon,/ });
    await expect(serum).toContainText('Salon A');
    await expect(shampoo).toContainText('Salon B');
    await expect(serum).toContainText(/19\s*zł/);
    await expect(serum.getByRole('img', { name: 'Serum' })).toBeVisible();
    const first = await serum.boundingBox(),
      second = await shampoo.boundingBox();
    expect(first!.y).toBeCloseTo(second!.y, 0);
    expect(second!.x).toBeGreaterThan(first!.x + first!.width);
    expect(second!.x + second!.width).toBeLessThanOrEqual(width);
    await page.getByRole('button', { name: 'Dodaj do koszyka: Serum, Salon A' }).click();
    expect(reads.splice(0).sort()).toEqual(salons.map((salon) => salon.slug));
    await page.getByRole('button', { name: 'Koszyk, 1' }).click();
    await expect(shampoo).toHaveCount(0);
    await serum.click();
    await expect(page.getByRole('button', { name: 'Odbiór w punkcie' })).toBeEnabled();
    await page.getByRole('button', { name: 'Odbiór w punkcie', exact: true }).click();
    await page.getByRole('button', { name: 'Usuń z koszyka: Serum, Salon A' }).click();
    await expect(page.getByRole('status')).toHaveText('Koszyk jest pusty');
    await page.getByRole('button', { name: 'Zamknij koszyk' }).click();
    await page.getByRole('button', { name: pl.shop.backToShop }).click();
    await page.getByRole('button', { name: pl.shop.categories.skin_care }).click();
    await expect(serum).toBeVisible();
    await expect(shampoo).toHaveCount(0);
    await page.getByLabel(pl.shop.search).fill('szam');
    await expect(page.getByRole('status')).toHaveText(pl.shop.noMatch);
    await page.getByRole('button', { name: pl.catalog.clearLanguages }).click();
    await expect(shampoo).toBeVisible();
    // Browsing never reads a salon again; each of the two basket openings reads its own salon once.
    expect(reads).toEqual(['nm-one', 'nm-one']);
    expect(globalReads).toEqual([]);
  });
}
