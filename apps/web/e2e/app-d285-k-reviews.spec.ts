import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const slug = 'studio-k';
const base = '**/v1/public/locations/' + slug;
const ola = { staffId: 'ola', displayName: 'Ola', average: 5, count: 1 };
const jan = { staffId: 'jan', displayName: 'Jan', average: 3, count: 1 };
const first = {
  id: 'a',
  staffName: 'Ola',
  rating: 5,
  text: 'Super',
  createdAt: '2026-12-24T10:00:00Z',
};
const added = { ...first, id: 'c', text: 'Polecam', createdAt: '2026-12-26T10:00:00Z' };

for (const filter of ['rating', 'specialist']) {
  test(`new review updates totals after filtering by ${filter}`, async ({ page }) => {
    await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.route(base, (route) =>
      route.fulfill({
        json: {
          slug,
          name: 'Studio K',
          city: 'Warszawa',
          addressLine: '',
          postalCode: '',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          todayHours: { date: '2026-12-26', intervals: [] },
          services: [],
          staff: [],
          categories: [],
          photos: [],
          languages: [],
          openingHours: [],
        },
      }),
    );
    await page.route(base + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
    let published = false;
    await page.route(base + '/reviews*', (route) => {
      const query = new URL(route.request().url()).searchParams;
      const specialist = query.get('staffId') === 'ola';
      const filtered = specialist || query.get('rating') === '5';
      published ||= filtered;
      return route.fulfill({
        json: {
          enabled: true,
          nextBefore: null,
          count: specialist ? 2 : published ? 3 : 2,
          average: specialist ? 5 : published ? 4.33 : 4,
          stars: [0, 0, specialist ? 0 : 1, 0, published ? 2 : 1],
          staff: [published ? { ...ola, count: 2 } : ola, jan],
          items: [
            ...(published ? [added] : []),
            first,
            ...(filtered ? [] : [{ ...first, id: 'b', staffName: 'Jan', rating: 3, text: 'OK' }]),
          ],
        },
      });
    });
    await page.goto(app.url + '/pl/b/' + slug);
    const reviews = page.getByRole('region', { name: pl.salonReviews.title });
    await reviews
      .getByRole('radio', { name: filter === 'rating' ? '★ 5 (1)' : 'Ola ★ 5,0 (1)' })
      .click();
    await expect(reviews.getByText(added.text)).toBeVisible();
    await expect(reviews).toContainText('★ 4,3 · opinie: 3');
    await expect(reviews.getByText('OK', { exact: true })).toHaveCount(0);
    await expect(reviews.getByRole('radio', { name: 'Ola ★ 5,0 (2)' })).toBeVisible();
  });
}
