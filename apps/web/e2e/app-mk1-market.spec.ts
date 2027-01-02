import { expect, test } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  locale: 'pl-PL',
  isMobile: true,
  geolocation: { latitude: 52.2, longitude: 21 },
  permissions: ['geolocation'],
});

for (const width of [320, 390]) {
  test(
    'Market cards, filters and salon-specific basket at 130% and ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      const salons = [
        { slug: 'jasna', name: 'Studio Jasna' },
        { slug: 'polna', name: 'Studio Polna' },
        { slug: 'centrum', name: 'Studio Centrum' },
      ];
      await recentMarketSalons(page, ...salons);
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await page.route('**/v1/public/locations?*', (r) =>
        r.fulfill({ json: { items: salons.map((s, i) => ({ ...s, distanceKm: i + 1 })) } }),
      );
      const paste = {
        name: 'Pasta matowa',
        category: 'styling',
        brand: 'Forma',
        catalogProductId: 'matte',
        photoId: 'jar',
      };
      await page.route('**/v1/public/photos/jar', (r) =>
        r.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect x="36" y="58" width="88" height="44" rx="8" fill="#c8a572"/></svg>',
        }),
      );
      for (const [i, salon] of salons.entries()) {
        const path = '**/v1/public/locations/' + salon.slug;
        await page.route(path, (r) =>
          r.fulfill({ json: { ...salon, city: 'Warszawa', addressLine: 'Jasna ' + (i + 1) } }),
        );
        await page.route(path + '/products', (r) =>
          r.fulfill({
            json: {
              ...salonStock([
                {
                  ...paste,
                  id: 'jar-' + i,
                  available: i !== 2,
                  priceGrosze: [7900, 7200, 6000][i],
                },
                ...(i
                  ? []
                  : [
                      {
                        id: 'oil',
                        name: 'Olejek',
                        brand: 'Natura',
                        category: 'beard',
                        available: true,
                        priceGrosze: 4900,
                      },
                      {
                        id: 'gel',
                        name: 'Żel',
                        brand: 'Forma',
                        category: 'styling',
                        available: false,
                        priceGrosze: 3200,
                      },
                    ]),
              ]),
              ...(i === 0
                ? { fulfillment: ['pickup_at_salon', 'shipping'], shippingPriceGrosze: 1500 }
                : {}),
            },
          }),
        );
      }
      await page.goto(app.url);
      await page.getByRole('tab', { name: 'Market', exact: true }).click();
      await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }), width);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const card = page.getByRole('button', { name: /^Pasta matowa,/ });
      await expect(page.getByRole('heading', { name: 'Polecane' })).toBeVisible();
      await expect(card).toHaveCount(1);
      await expect(card).toContainText('od 72 zł');
      await expect(card).toContainText('w 3 salonach');
      await button('Dodaj do koszyka: Olejek, Studio Jasna').click();
      await expect(button('Koszyk, 1')).toBeVisible();
      await button('Dodaj do ulubionych: Pasta matowa').click();
      await button('Ulubione produkty').click();
      await expect(card).toBeVisible();
      await expect(page.getByRole('button', { name: /^Olejek,/ })).toHaveCount(0);
      await button('Ulubione produkty').click();
      await button('Wszystko').click();
      await button('Salon').click();
      await button('Salon, Studio Jasna').click();
      await card.click();
      await expect(button('Do koszyka · 79 zł')).toBeInViewport({ ratio: 1 });
      await button('‹ Sklep').click();
      await button('Salon, Studio Jasna').click();
      await button('Salon, Wszystko').click();
      await button('Stylizacja').click();
      await expect(page.getByRole('heading', { name: 'Stylizacja' })).toBeVisible();
      await button('Filtry').click();
      const high = page.getByRole('slider', { name: 'Cena do' });
      await high.press('Home');
      await expect(button('Pokaż 1 produkt')).toBeVisible();
      await high.press('End');
      await expect(button('Pokaż 2 produkty')).toBeVisible();
      await page.getByRole('switch', { name: 'Dostępne' }).click();
      await button('Pokaż 1 produkt').click();
      await expect(page.getByRole('button', { name: /^Żel,/ })).toHaveCount(0);
      await button('Wybierz salon: Pasta matowa').click();
      const add = button('Do koszyka · 72 zł');
      await expect(add).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: /Kurier/ })).toHaveCount(0);
      await expect(page.getByRole('radio').filter({ hasText: 'Studio Centrum' })).toBeDisabled();
      await button('Najbliżej').click();
      await expect(page.getByRole('radio').first()).toContainText('Studio Jasna');
      await page.getByRole('radio').first().click();
      // The courier of this salon is a line of its own, with the delivery in the sum.
      await expect(page.getByRole('radio').filter({ hasText: /79 zł \+ kurier/ })).toBeVisible();
      const selected = button('Do koszyka · 79 zł');
      await expect(selected).toBeInViewport({ ratio: 1 });
      const box = (await selected.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(
        (await page.getByRole('tablist').boundingBox())!.y,
      );
      await selected.click();
      await expect(page.getByRole('heading', { name: 'Koszyk' })).toBeVisible();
      await expect(button('Usuń z koszyka: Pasta matowa, Forma, Studio Jasna')).toBeVisible();
      await expect(card).toHaveAccessibleName('Pasta matowa, Forma, Studio Jasna, 79 zł');
      await expect(card.locator('..').getByText('79 zł', { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    },
  );
}
