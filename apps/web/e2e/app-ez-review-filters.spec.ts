import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const slug = 'studio-ez';
const base = '**/v1/public/locations/' + slug;
let app: Awaited<ReturnType<typeof serveApp>>;

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const action of ['reselect the specialist', 'return to the rating after a failed switch']) {
  test(`loaded reviews keep their cursor when clients ${action}`, async ({ page }) => {
    await page.route(base, (route) =>
      route.fulfill({
        json: {
          slug,
          name: 'Studio EZ',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          city: 'Warszawa',
          addressLine: 'Jasna 1',
          postalCode: '00-001',
          phone: null,
          todayHours: { date: '2026-11-30', intervals: [] },
          services: [],
          staff: [],
          categories: [],
          photos: [],
          openingHours: [],
          languages: [],
        },
      }),
    );
    await page.route(base + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
    const requests: string[] = [];
    await page.route(base + '/reviews*', (route) => {
      const url = new URL(route.request().url());
      requests.push(url.search);
      if (url.searchParams.get('rating') === '5') return route.abort();
      const before = url.searchParams.get('before');
      const id = before === 'second' ? 'third' : before === 'first' ? 'second' : 'first';
      return route.fulfill({
        json: {
          enabled: true,
          count: 5,
          average: 4.4,
          stars: [0, 0, 0, 3, 2],
          staff: [
            { staffId: 'ewa', displayName: 'Ewa', average: 4.25, count: 4 },
            { staffId: 'jan', displayName: 'Jan', average: 5, count: 1 },
          ],
          items: [
            {
              id,
              text: id,
              rating: 4,
              staffName: 'Ewa',
              serviceName: 'Cięcie',
              createdAt: '2026-11-29T10:00:00Z',
            },
          ],
          nextBefore: id === 'third' ? null : id,
        },
      });
    });

    await page.goto(app.url + '/pl/b/' + slug);
    const reviews = page.getByRole('region', { name: t.salonReviews.title });
    const ewa = reviews.getByRole('radio', { name: /^Ewa / });
    const four = reviews.getByRole('radio', { name: '★ 4 (3)' });
    const more = reviews.getByRole('button', { name: t.salonReviews.more });
    await ewa.click();
    await expect(ewa).toBeChecked();
    await four.click();
    await expect(four).toBeChecked();
    await more.click();
    await expect(reviews.getByText('second', { exact: true })).toBeVisible();

    const query = '?staffId=ewa&rating=4';
    const expected = ['', '?staffId=ewa', query, query + '&before=first'];
    if (action === 'reselect the specialist') {
      await ewa.click();
    } else {
      await reviews.getByRole('radio', { name: '★ 5 (2)' }).click();
      await expect(reviews.getByRole('alert')).toBeVisible();
      expected.push('?staffId=ewa&rating=5');
      await four.click();
      await expect(reviews.getByRole('alert')).toHaveCount(0);
    }
    await more.click();
    await expect(reviews.getByText('third', { exact: true })).toBeVisible();
    await expect(four).toBeChecked();
    await expect(reviews.getByText('second', { exact: true })).toBeVisible();
    expect(requests).toEqual([...expected, query + '&before=second']);
  });
}
