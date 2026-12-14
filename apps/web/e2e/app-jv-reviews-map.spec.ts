import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

const studio = {
  slug: 'jv',
  name: 'Studio JV',
  latitude: 52.22,
  longitude: 21.02,
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  bookable: true,
  todayHours: [],
  rating: null,
  languages: [],
  priceFromGrosze: null,
  distanceKm: null,
};
const locations = '**/v1/public/locations';
const detail = {
  ...studio,
  todayHours: { date: '2026-12-04', intervals: [] },
  photos: [],
  openingHours: [],
  categories: [],
  staff: [],
  services: [],
};
const emptyReviews = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  staff: [],
  items: [],
  nextBefore: null,
};

for (const width of [320, 1280]) {
  test('offline map opens salon with reviews and nearest links at ' + width, async ({ page }) => {
    const t = DICTIONARIES.pl;
    const neighbors = [7, 0, 2].map((distanceKm) => ({
      ...studio,
      distanceKm,
      slug: 'jv-' + distanceKm,
      name: 'Studio ' + distanceKm,
    }));
    let failed = false;
    await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await page.route(locations + '?*', (route) => {
      const near = new URL(route.request().url()).searchParams.get('nearSalon');
      if (near && !failed) {
        failed = true;
        return route.abort();
      }
      const items = near === studio.slug ? neighbors : near ? [] : [studio];
      return route.fulfill({
        json: {
          items,
          total: items.length,
          page: 1,
          pageCount: 1,
          openNowCount: 0,
          languageCounts: {},
          specialtyCounts: {},
        },
      });
    });
    await page.route(locations + '/jv', (route) => route.fulfill({ json: detail }));
    await page.route(locations + '/jv-0', (route) =>
      route.fulfill({ json: { ...detail, slug: 'jv-0', name: 'Studio 0' } }),
    );
    await page.route(locations + '/*/reviews*', (route) => route.fulfill({ json: emptyReviews }));
    await page.route(locations + '/*/free-today', (route) =>
      route.fulfill({ json: { staffIds: [] } }),
    );
    await page.goto(app.url);
    await enlargeText(page.getByText(homeWords('pl').search));
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
    await page.getByRole('button', { name: t.catalog.viewMap }).click();
    const map = page.getByRole('region', { name: t.catalog.mapTitle });
    await expect(map.getByRole('alert')).toHaveText(t.catalog.mapOffline);
    const credit = page.getByRole('link', { name: 'OpenStreetMap' });
    const box = await credit.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    await map.getByRole('button', { name: fill(t.catalog.marker, { name: studio.name }) }).click();
    await page
      .getByRole('region', { name: studio.name, exact: true })
      .getByRole('button', { name: t.salon.book + ': ' + studio.name })
      .click();
    const reviews = page.getByRole('region', { name: t.salonReviews.title });
    await expect(reviews.getByRole('status')).toHaveText(t.salonReviews.empty);
    await expect(reviews).toHaveText(t.salonReviews.empty);
    await page.getByRole('button', { name: t.retry, exact: true }).click();
    const links = page.getByRole('link', { name: /^Studio \d+$/ });
    await expect(links).toHaveCount(3);
    for (const [i, km] of [0, 2, 7].entries()) {
      await expect(links.nth(i)).toHaveAccessibleName('Studio ' + km);
    }
    await expect(links.first()).toHaveAccessibleDescription(/0,0 km/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const loaded = page.waitForResponse(
      (response) => new URL(response.url()).searchParams.get('nearSalon') === 'jv-0',
    );
    await links.first().click();
    await loaded;
    await expect(page.getByRole('heading', { name: 'Studio 0', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: t.salon.nearbyTitle })).toHaveCount(0);
  });
}

for (const locale of LOCALES.filter((locale) => locale !== 'pl')) {
  test.describe(locale, () => {
    test.use({ locale });
    test('localized empty reviews', async ({ page }) => {
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await page.route(locations + '/jv', (route) => route.fulfill({ json: detail }));
      await page.route(locations + '/jv/reviews*', (route) =>
        route.fulfill({ json: emptyReviews }),
      );
      await page.goto(app.url + '/' + locale + '/b/jv');
      const { title, empty } = DICTIONARIES[locale].salonReviews;
      const reviews = page.getByRole('region', { name: title, exact: true });
      await expect(reviews.getByRole('status')).toHaveText(empty);
      await expect(reviews).toHaveText(empty);
    });
  });
}

test('paging through one hundred reviews keeps earlier rows and reads each page once', async ({
  page,
}) => {
  const size = 20;
  const total = 100;
  const offsets: number[] = [];
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route(locations + '/jv', (route) => route.fulfill({ json: detail }));
  await page.route(locations + '/jv/reviews*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('before'));
    offsets.push(offset);
    const items = Array.from({ length: size }, (_, i) => ({
      id: String(offset + i),
      rating: 5,
      text: 'Opinia JV ' + (offset + i),
      createdAt: '2026-12-03T10:00:00Z',
      staffName: 'Ola',
      serviceName: 'Strzyżenie',
    }));
    return route.fulfill({
      json: {
        ...emptyReviews,
        count: total,
        average: 5,
        items,
        stars: [0, 0, 0, 0, total],
        nextBefore: offset + size < total ? String(offset + size) : null,
      },
    });
  });
  await page.goto(app.url + '/pl/b/jv');
  const reviews = page.getByRole('region', { name: DICTIONARIES.pl.salonReviews.title });
  const more = reviews.getByRole('button', { name: DICTIONARIES.pl.salonReviews.more });
  for (let count = size; count <= total; count += size) {
    await expect(reviews.getByText(/^Opinia JV /)).toHaveCount(count);
    if (count < total) await more.click();
  }
  await expect(reviews.getByText('Opinia JV 0', { exact: true })).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(offsets).toEqual([0, 20, 40, 60, 80]);
});
