import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
const t = DICTIONARIES.pl.catalog;
test.use({ locale: 'pl-PL', viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  const items = ['Magnolia', 'Iris'].map((name, i) => ({
    name,
    slug: name.toLowerCase(),
    city: 'Warszawa',
    addressLine: 'Jasna 12',
    postalCode: '00-001',
    latitude: 52.23 + i * 0.1,
    longitude: 21.01,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    languages: [],
    specialties: [],
    todayHours: [],
    rating: null,
    reviewCount: 0,
    distanceKm: null,
    priceFromGrosze: null,
  }));
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({
      json: {
        items,
        total: 2,
        page: 1,
        pageCount: 1,
        openNowCount: 0,
        specialtyCounts: {},
        languageCounts: {},
      },
    }),
  );
});

test('retrying nearby clears the location error once GPS succeeds', async ({ page, context }) => {
  await context.clearPermissions();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(ok: PositionCallback, fail: PositionErrorCallback) {
          if (localStorage.getItem('retry'))
            ok({ coords: { latitude: 52.23, longitude: 21.01 } } as GeolocationPosition);
          else {
            localStorage.setItem('retry', '1');
            fail({ code: 1 } as GeolocationPositionError);
          }
        },
      },
    });
  });
  await page.goto(app.url);
  await page.getByRole('button', { name: 'Lokalizacja: Warszawa, zmień' }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('retry'))).toBe('1');
  await context.grantPermissions(['geolocation'], { origin: app.url });
  await page.getByText('W pobliżu mnie').click();
  await expect(page.getByText('· GPS')).toBeVisible();
  await expect(page.getByText(t.locationFailed)).toHaveCount(0, { timeout: 2000 });
});

test('the newly focused salon card never announces the previous availability', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**/locations/*/free-today*', (route) =>
    route.fulfill({
      json: { staffIds: route.request().url().includes('/magnolia/') ? ['a'] : [] },
    }),
  );
  await page.goto(app.url);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(homeWords('pl').search).click();
  await button(t.viewMap).click();
  const marker = (name: string) => button(fill(t.marker, { name }));
  await marker('Magnolia').click();
  await expect(page.getByText('● ' + t.freeToday, { exact: true })).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener('focusin', (event) => {
      const target = event.target as HTMLElement;
      if (target.textContent === 'Iris')
        sessionStorage.setItem('card', target.closest('[role="region"]')?.textContent ?? '');
    });
  });
  await marker('Iris').click();
  await expect(page.getByText(t.notFreeToday, { exact: true })).toBeVisible();
  const card = await page.evaluate(() => sessionStorage.getItem('card'));
  expect(card).toContain('Iris');
  expect(card).not.toContain('● ' + t.freeToday);
});
