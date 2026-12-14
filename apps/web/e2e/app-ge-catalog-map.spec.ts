import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { catalogFilters } from '../../mobile-client/src/locales/catalogFilters';
import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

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
  slug: 'ge',
  name: 'Studio Magnolia',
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
const results = { ...empty, items: [salon], total: 2, pageCount: 2 };
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'en'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 800 }, isMobile: true });
      test('unavailable location, late search and retry of the next page', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.addInitScript((missing) => {
          Object.defineProperty(navigator, 'geolocation', {
            value: missing
              ? undefined
              : {
                  getCurrentPosition(_success: unknown, fail: (reason: unknown) => void) {
                    fail({ code: 1 });
                  },
                },
          });
        }, width === 320);
        let tilesOnline = false;
        await page.route('https://tile.openstreetmap.org/**', (route) =>
          tilesOnline
            ? route.fulfill({
                contentType: 'image/png',
                body: Buffer.from(
                  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
                  'base64',
                ),
              })
            : route.abort('internetdisconnected'),
        );
        let late: Route | undefined;
        let nextPageReads = 0;
        await page.route('**/v1/public/locations?**', (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (params.get('q') === 'old') {
            late = route;
            return;
          }
          if (params.get('page') === '2') {
            if (++nextPageReads === 1) return route.abort('internetdisconnected');
            return route.fulfill({
              json: {
                ...results,
                page: 2,
                items: [{ ...salon, name: 'Studio Iris', slug: 'iris' }],
              },
            });
          }
          return route.fulfill({ json: params.get('q') === 'new' ? results : empty });
        });
        await page.goto(app.url);
        if (width === 320)
          await enlargeText(page.getByText(homeWords(locale).search, { exact: true }));
        await button(homeWords(locale).search).click();
        const near = button(t.catalog.near);
        const filters = page.getByTestId('catalog-filters');
        const field = page.getByRole('searchbox', { name: t.catalog.search });
        expect(
          Math.abs((await filters.boundingBox())!.y - (await field.boundingBox())!.y),
        ).toBeLessThan(8);
        await filters.click();
        await near.click();
        await expect(
          page.getByRole('alert').filter({ hasText: t.catalog.locationFailed }),
        ).toBeVisible();
        await expect(filters).toHaveAccessibleName(catalogFilters[locale].filters + ' (0)');
        const search = page.getByRole('searchbox', { name: t.catalog.search });
        // Advance the typing debounce while the old response remains in flight.
        await page.clock.install();
        await search.fill('old');
        await page.clock.fastForward(350);
        await expect.poll(() => Boolean(late), { intervals: [10, 25, 50] }).toBe(true);
        await search.fill('new');
        await page.clock.fastForward(350);
        const first = page.getByRole('article', { name: salon.name });
        await expect(
          first.getByRole('button', { name: `${t.catalog.open}, ${salon.name}`, exact: true }),
        ).toBeVisible();
        await late!.fulfill({ json: empty });
        await button(t.catalog.viewMap).click();
        await button(fill(t.catalog.marker, { name: salon.name })).click();
        await expect(page.getByRole('region', { name: salon.name, exact: true })).toBeVisible();
        const map = page.getByRole('region', { name: t.catalog.mapTitle });
        await expect(map.getByRole('alert')).toHaveText(t.catalog.mapOffline);
        tilesOnline = true;
        const tileReload = page.waitForResponse(
          (response) =>
            response.url().startsWith('https://tile.openstreetmap.org/') && response.ok(),
        );
        await button(t.retry).click();
        await tileReload;
        await expect(map.getByRole('alert')).toHaveCount(0);
        await button(t.catalog.viewList).click();
        await button(t.catalog.more).click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await expect(first).toBeVisible();
        await button(t.retry).click();
        await expect(page.getByRole('article')).toHaveCount(2);
        expect(nextPageReads).toBe(2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }
}
