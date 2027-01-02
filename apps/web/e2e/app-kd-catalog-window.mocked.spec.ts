import { expect, test } from '@playwright/test';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { serveApp } from './mobile-app';

const COUNT = 80;
const salons = Array.from({ length: COUNT }, (_, i) => ({
  slug: 'salon-' + i,
  name: 'Studio ' + i,
  latitude: null,
  longitude: null,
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
}));
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', viewport: { width: 390, height: 600 } });

test('at no screen height does the catalogue draw the whole list at once', async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [], salons: [] } }));
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({
      json: {
        items: salons,
        page: 1,
        total: COUNT,
        pageCount: 1,
        specialtyCounts: {},
        languageCounts: {},
        openNowCount: 0,
      },
    }),
  );
  await page.goto(app.url);
  await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
  const rows = page.getByRole('article');
  await expect(rows.nth(1)).toBeVisible();
  const tops = await rows.evaluateAll((all) =>
    all.slice(0, 2).map((row) => row.getBoundingClientRect().top),
  );
  const step = tops[1]! - tops[0]!;
  expect(step).toBeGreaterThan(50);

  // The rendered window ends at every possible place of a row once.
  const drawn: number[] = [];
  for (let height = 600; height <= 600 + step; height += 4) {
    await page.setViewportSize({ width: 390, height });
    // Rows are added in batches: wait until the number stays the same.
    let count = -1;
    for (let next = await rows.count(); next !== count; next = await rows.count()) {
      count = next;
      await page.waitForTimeout(200);
    }
    drawn.push(count);
  }
  expect(Math.max(...drawn), 'rows drawn: ' + drawn.join(', ')).toBeLessThan(COUNT / 2);
});
