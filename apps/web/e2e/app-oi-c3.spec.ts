import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const slug = 'studio-po';
const location = '**/v1/public/locations/' + slug;
const empty = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  staff: [],
  items: [],
  nextBefore: null,
};
const review = { id: 'one', rating: 5, text: 'Świetne cięcie!', createdAt: '2026-12-08T08:00:00Z' };

for (const width of [320, 390]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 844 }, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await page.route(location, (route) =>
        route.fulfill({
          json: {
            slug,
            name: 'Studio PO',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            services: [],
            photos: [],
            categories: [],
            staff: [],
            languages: [],
            openingHours: [],
          },
        }),
      );
      await page.route(location + '/free-today', (route) =>
        route.fulfill({ json: { staffIds: [] } }),
      );
    });

    test('empty reviews show a single localized line', async ({ page }) => {
      await page.route(location + '/reviews*', (route) => route.fulfill({ json: empty }));
      await page.goto(app.url + '/pl/b/' + slug);
      const tab = page.getByRole('tab', { name: 'Opinie' });
      await enlargeText(tab.getByText('Opinie'), width);
      await tab.click();
      const reviews = page.getByRole('region', { name: 'Opinie', exact: true });
      await expect(reviews.getByRole('status')).toBeVisible();
      await expect(reviews).toHaveText('Brak opinii');
    });

    test('retry restores the count and first review', async ({ page }) => {
      let reads = 0;
      await page.route(location + '/reviews*', (route) =>
        ++reads === 1
          ? route.abort()
          : route.fulfill({
              json: { ...empty, count: 1, average: 5, stars: [0, 0, 0, 0, 1], items: [review] },
            }),
      );
      await page.goto(app.url + '/pl/b/' + slug);
      const tab = page.getByRole('tab', { name: 'Opinie' });
      await enlargeText(tab.getByText('Opinie'), width);
      await tab.click();
      const reviews = page.getByRole('region', { name: 'Opinie', exact: true });
      await expect(reviews.getByRole('alert')).toHaveText(pl.error.network);
      await expect(reviews.getByRole('status')).toHaveCount(0);
      await reviews.getByRole('button', { name: 'Spróbuj ponownie' }).click();
      await expect(reviews.getByText('★ 5,0 · opinie: 1', { exact: true })).toBeVisible();
      await expect(reviews.getByText(review.text, { exact: true })).toBeVisible();
      await expect(reviews.getByRole('alert')).toHaveCount(0);
      expect(reads).toBe(2);
    });
  });
}
