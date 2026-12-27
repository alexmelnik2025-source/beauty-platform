import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({
      json: {
        items: [],
        page: 1,
        pageCount: 0,
        total: 0,
        specialtyCounts: {},
        languageCounts: {},
        openNowCount: 0,
      },
    }),
  );
  await page.goto(app.url);
  await expect(page.getByText(pl.discovery.noRecommendations)).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
});

test('a stalled city lookup reports a network error and a new query clears it', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Lokalizacja: Warszawa, zmień' }).click();
  const field = page.getByRole('textbox', { name: 'Inne miasto lub dzielnica' });
  await page.clock.install();
  await page.route('**/v1/public/locations?*q=Krakow*', () => {});
  const started = page.waitForRequest(/locations\?.*q=Krakow/);
  await field.fill('Krakow');
  await started;
  await page.clock.fastForward(31000);
  await expect(page.getByText(pl.error.network)).toBeVisible();
  await field.fill('Gdansk');
  await expect(page.getByText(pl.error.network)).toHaveCount(0);
  await expect(page.getByText(pl.catalog.noMatch)).toBeVisible();
});

test('the filter count leaves the filter icon visible at 200%', async ({ page }) => {
  await page.getByRole('button', { name: pl.specialty.barber, exact: true }).click();
  const button = page.getByTestId('catalog-filters');
  const badge = button.getByText('1', { exact: true });
  await expect(badge).toHaveCSS('font-size', '24px');
  const icon = button.locator(':scope > div').first();
  const countBox = (await badge.boundingBox())!;
  const iconBox = (await icon.boundingBox())!;
  expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(countBox.x);
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
});
