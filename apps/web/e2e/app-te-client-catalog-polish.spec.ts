import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { catalogFilters } from '../../mobile-client/src/locales/catalogFilters';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

const empty = {
  items: [],
  page: 1,
  total: 0,
  pageCount: 0,
  specialtyCounts: {},
  languageCounts: {},
  openNowCount: 0,
};
const salon = {
  slug: 'te',
  bookable: true,
  name: 'Studio Magnolia — Pracownia Fryzjerska Warszawa Centrum',
  latitude: 52.23,
  longitude: 21.01,
  addressLine: 'Jasna 12',
  postalCode: '00-001',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  todayHours: [],
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await mockSalonNames(page);
  await page.route('**/v1/public/shop/products?*', (route) => route.fulfill({ json: empty }));
  await page.route('**/v1/public/locations/te/free-today', (route) =>
    route.fulfill({ json: { staffIds: [] } }),
  );
});

async function checkControl(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toHaveAccessibleName(/\S/);
  const fits = await control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return (
      box.width >= 44 &&
      box.height >= 44 &&
      box.left >= 0 &&
      box.right <= innerWidth &&
      el.scrollWidth <= el.clientWidth + 1 &&
      el.scrollHeight <= el.clientHeight + 1
    );
  });
  expect(fits).toBe(true);
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 700 }, isMobile: true });
      test('130% text, empty search and retry with the same query', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        let reads = 0;
        await page.route('**/v1/public/locations?*', (route) => {
          const query = new URL(route.request().url()).searchParams.get('q');
          if (query === 'Magnolia') {
            if (++reads === 1) return route.abort('internetdisconnected');
            return route.fulfill({ json: { ...empty, items: [salon], total: 1, pageCount: 1 } });
          }
          return route.fulfill({ json: empty });
        });
        await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
        await page.goto(app.url);
        await enlargeText(page.getByText(homeWords(locale).search, { exact: true }), width);
        await button(homeWords(locale).search).click();
        const field = page.getByRole('searchbox', { name: t.catalog.search });
        await checkControl(field);
        await checkControl(button(catalogFilters[locale].filters));
        await searchFor(field, 'xyz');
        const clear = button(t.catalog.clearLanguages);
        await checkControl(clear);
        await expect(page.getByText(t.catalog.noMatch, { exact: true })).toBeVisible();
        await expect(page.getByText(fill(t.catalog.found, { n: '0' }))).toHaveCount(0);
        await clear.click();
        await expect(field).toHaveValue('');
        await button(t.catalog.searchGo).click();
        await expect(field).toBeFocused();
        await page.setViewportSize({ width, height: 350 });
        await expect(field).toBeInViewport({ ratio: 1 });
        await searchFor(field, 'Magnolia');
        await expect(page.getByRole('alert')).toHaveText(t.error.network);
        await checkControl(button(t.retry));
        await button(t.retry).click();
        await expect(field).toHaveValue('Magnolia');
        await checkControl(button(t.catalog.open + ', ' + salon.name));
        expect(reads).toBe(2);
        await page.setViewportSize({ width, height: 700 });
        await button(t.catalog.viewMap).click();
        const pin = button(fill(t.catalog.marker, { name: salon.name }));
        await checkControl(pin);
        const offline = page.getByRole('region', { name: t.catalog.mapTitle }).getByRole('alert');
        await expect(offline).toHaveText(t.catalog.mapOffline);
        const box = (await pin.boundingBox())!;
        expect((await offline.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
        await pin.click();
        await checkControl(button(t.salon.book + ': ' + salon.name));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });

      test('long salon names in recent, nearby and favorite salons', async ({ page }) => {
        const t = DICTIONARIES[locale];
        await page.addInitScript((item) => {
          localStorage.setItem('beauty.client.session', 'te-client');
          localStorage.setItem('beauty.catalog.recent', JSON.stringify([item]));
        }, salon);
        await page.route('**/v1/client/me/contact', (route) =>
          route.fulfill({ json: { email: 'te@example.test', name: null, phone: null } }),
        );
        await page.route('**/v1/client/me', (route) =>
          route.fulfill({ json: { id: 'te', email: 'te@example.test', locale } }),
        );
        await page.route('**/v1/client/appointments?*', (route) =>
          route.fulfill({ json: { items: [] } }),
        );
        await page.route('**/v1/client/waitlist', (route) =>
          route.fulfill({ json: { items: [] } }),
        );
        await page.route('**/v1/client/favorites', (route) =>
          route.fulfill({ json: { items: [salon] } }),
        );
        const base = '**/v1/public/locations/te';
        await page.route(base, (route) =>
          route.fulfill({
            json: {
              ...salon,
              todayHours: { date: '2026-12-16', intervals: [] },
              openingHours: [],
              photos: [],
              categories: [],
              services: [],
              staff: [],
            },
          }),
        );
        await page.route(base + '/reviews*', (route) =>
          route.fulfill({ json: { enabled: false, items: [] } }),
        );
        const neighbor = { ...salon, slug: 'neighbor', name: salon.name + ' II', distanceKm: 1.2 };
        await page.route('**/v1/public/locations?*', (route) => {
          const nearby =
            new URL(route.request().url()).searchParams.get('nearSalon') === salon.slug;
          return route.fulfill({
            json: nearby ? { ...empty, items: [neighbor], total: 1, pageCount: 1 } : empty,
          });
        });
        await page.goto(app.url);
        const recent = page.getByRole('group', { name: t.catalog.recent });
        await enlargeText(recent.getByRole('heading'), width);
        const open = recent.getByRole('button', { name: salon.name });
        await checkControl(open);
        await open.click();
        const link = page.getByRole('link', { name: neighbor.name });
        await checkControl(link);
        await expect(link).toHaveAccessibleDescription(/1[,.]2/);
        await page.getByRole('button', { name: t.salon.back, exact: true }).click();
        await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
        await page.getByRole('tab', { name: t.favorites.tab }).click();
        const card = page.getByRole('article', { name: salon.name });
        await checkControl(card.getByRole('button', { name: t.salon.book + ': ' + salon.name }));
        await card.getByRole('button', { name: t.catalog.more }).click();
        await checkControl(
          card.getByRole('button', { name: t.favorites.remove + ': ' + salon.name }),
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }
}
