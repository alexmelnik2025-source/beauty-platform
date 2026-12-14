import { mockBookingAccount } from './booking-account';
import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
test.beforeEach(async ({ page, locale }) => {
  await mockBookingAccount(page, locale?.split('-')[0]);
});
test.use({ viewport: { width: 320, height: 640 }, isMobile: true, locale: 'pl-PL' });

test('starts another booking from the same recent salon after reopening the app', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    const salon = { slug: 'studio-fa', name: 'Studio FA' };
    await page.addInitScript(({ slug }) => {
      if (!localStorage.getItem('beauty.catalog.recent')) {
        localStorage.setItem(
          'beauty.catalog.recent',
          JSON.stringify([{ slug: ' ' + slug, name: 'Studio' }]),
        );
      }
    }, salon);
    await page.route('**/v1/public/locations?*', (r) =>
      r.fulfill({ json: { items: [], total: 0, openNowCount: 0 } }),
    );
    const location = '**/v1/public/locations/' + salon.slug;
    await page.route(location, (r) =>
      r.fulfill({
        json: {
          ...salon,
          addressLine: '',
          city: '',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          categories: [],
          photos: [],
          languages: [],
          todayHours: { date: new Date().toISOString().slice(0, 10), intervals: [] },
          openingHours: [],
          staff: [],
          services: [
            {
              id: 'cut',
              name: 'Cięcie FA',
              durationMinutes: 30,
              priceFromGrosze: 5000,
              priceToGrosze: 5000,
            },
          ],
        },
      }),
    );
    await page.route(location + '/free-today', (r) => r.fulfill({ json: { staffIds: [] } }));
    await page.route(location + '/reviews*', (r) =>
      r.fulfill({ json: { enabled: false, items: [] } }),
    );
    await page.goto(app.url);
    const recent = page.getByRole('group', { name: t.catalog.recent, exact: true });
    for (const name of ['Studio', salon.name]) {
      await recent.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: t.salon.book, exact: true }).click();
      await expect(
        page.getByRole('heading', { name: t.book.pickService, exact: true }),
      ).toBeVisible();
      await expect(page.getByText('Cięcie FA', { exact: true })).toBeVisible();
      await page.reload();
      const actions = recent.getByRole('button');
      await expect(actions).toHaveCount(2);
      await expect(actions.first()).toHaveAccessibleName(t.catalog.clearLanguages);
      await expect(actions.last()).toHaveAccessibleName(salon.name);
    }
  } finally {
    app.server.close();
  }
});
