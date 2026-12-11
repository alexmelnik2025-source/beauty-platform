import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salons = ['Studio Alfa', 'Studio Beta'].map((name, i) => ({
  name,
  slug: 'studio-' + i,
  languages: [i ? 'uk' : 'pl'],
  latitude: 52.22 + i / 100,
  longitude: 21.01,
  city: 'Warszawa',
  addressLine: 'Długa 2',
  postalCode: '00-001',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  bookable: true,
  todayHours: [],
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
}));

for (const width of [320, 390]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 640 }, locale: 'pl-PL' });
    test('catalogue starts with results and preserves filters across list and map', async ({
      page,
    }) => {
      await page.route('**/v1/public/locations?*', (route) => {
        const language = new URL(route.request().url()).searchParams.get('language');
        const items = salons.filter((salon) => !language || salon.languages.includes(language));
        return route.fulfill({
          json: {
            items,
            total: items.length,
            page: 1,
            pageCount: 1,
            openNowCount: 0,
            languageCounts: { pl: 1, uk: 1, en: 0 },
            specialtyCounts: { barber: 2, nails: 0 },
          },
        });
      });
      await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Czego szukasz? Usługa, salon, miasto lub ulica').click();
      const cards = page.getByRole('article');
      await expect(cards.first().getByRole('heading')).toBeInViewport({ ratio: 1 });
      await expect(cards).toHaveCount(2);
      await button('Filtry (0)').click();
      await expect(button('angielski (0)')).toHaveCount(0);
      await expect(button('Manicure i pedicure (0)')).toHaveCount(0);
      await button('ukraiński (1)').click();
      await button('Pokaż wyniki (1)').click();
      await expect(cards).toHaveCount(1);
      await expect(cards).toHaveAccessibleName('Studio Beta');
      await button('Mapa').click();
      const map = page.getByRole('region', { name: 'Mapa salonów' });
      await expect(map).toBeVisible();
      await button('Lista').click();
      await expect(button('ukraiński ×')).toBeVisible();
      await expect(cards).toHaveCount(1);
      await button('Mapa').click();
      await button('Filtry (1)').click();
      await button('Wyczyść').click();
      await button('Pokaż wyniki (2)').click();
      await expect(map).toBeVisible();
      await expect(cards).toHaveCount(2);
      await button('Lista').click();
      await button('Filtry (0)').click();
      await button('polski (1)').click();
      await button('Pokaż wyniki (1)').click();
      await expect(cards).toHaveAccessibleName('Studio Alfa');
      await button('polski ×').click();
      await expect(cards).toHaveCount(2);
      await expect(button('Filtry (0)')).toBeVisible();
    });
  });
}
