import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 } });

test('a full review page keeps the long review and salon reply readable', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    const base = '**/v1/public/locations/studio-my';
    await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
    const salon = {
      slug: 'studio-my',
      name: 'Studio MY',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      photos: [],
      categories: [],
      staff: [],
      services: [],
      languages: [],
      openingHours: [],
    };
    await page.route(base, (route) => route.fulfill({ json: salon }));
    await page.route(base + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
    const text = 'Bardzo starannie. '.repeat(50).trim();
    const reply = 'Dziękujemy! '.repeat(60).trim();
    const items = Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      rating: 5,
      createdAt: '2026-12-05T05:55:00Z',
      text: i === 0 ? text : 'Opinia ' + i,
      reply: i === 0 ? reply : null,
    }));
    await page.route(base + '/reviews*', (route) =>
      route.fulfill({
        json: {
          enabled: true,
          count: items.length,
          average: 5,
          stars: [0, 0, 0, 0, 20],
          staff: [],
          items,
          nextBefore: null,
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-my');
    const reviews = page.getByRole('region', { name: pl.salonReviews.title });
    await enlargeText(reviews.getByRole('heading'));
    await expectFits(reviews.getByText(text, { exact: true }));
    await expectFits(reviews.getByText(reply, { exact: true }));
    await expect(reviews.getByLabel(pl.salonReviews.salonReply + ': ' + reply)).toBeVisible();
    await expect(reviews.getByText('Opinia 19', { exact: true })).toBeVisible();
  } finally {
    app.server.close();
  }
});
