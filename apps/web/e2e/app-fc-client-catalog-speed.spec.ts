import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { catalogFilters } from '../../mobile-client/src/locales/catalogFilters';
import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';
import { mockSalonNames } from './salon-search';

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
  slug: 'fc',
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

test.use({ locale: 'pl', viewport: { width: 320, height: 800 }, isMobile: true });
test('unchanged language filter keeps the second page and selected pin', async ({ page }) => {
  const t = DICTIONARIES.pl.catalog;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const reads: string[] = [];
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  await page.route('**/v1/public/locations/*/free-today', (route) =>
    route.fulfill({ json: { staffIds: ['a'] } }),
  );
  await page.route('**/v1/public/locations?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.get('q')) return route.fulfill({ json: empty });
    const number = params.get('page')!;
    reads.push(params.get('q') + '/' + number);
    return route.fulfill({
      json:
        number === '1'
          ? results
          : {
              ...results,
              page: 2,
              items: [{ ...salon, slug: 'iris', name: 'Studio Iris', latitude: 52.25 }],
            },
    });
  });
  await mockSalonNames(page);
  await page.goto(app.url);
  await button(homeWords('pl').search).click();
  await expect(page.getByText(t.noMatch, { exact: true })).toBeVisible();
  const search = page.getByRole('searchbox', { name: t.search });
  await search.fill(' Studio ');
  await search.press('Enter');
  await button(t.more).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await button(t.viewMap).click();
  await button(fill(t.marker, { name: salon.name })).click();
  const card = page.getByRole('region', { name: salon.name, exact: true });
  await expect(card).toContainText(t.freeToday);
  await page.getByTestId('catalog-filters').click();
  await button(t.allLanguages).click();
  await button(catalogFilters.pl.showResults + ' (2)').click();
  await expect(card).toContainText(t.freeToday);
  await expect(page.getByRole('article')).toHaveCount(2);
  expect(reads).toEqual(['Studio/1', 'Studio/2']);
});
