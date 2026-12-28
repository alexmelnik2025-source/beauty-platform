import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 568 }, isMobile: true, locale: 'pl-PL' });

test('a successful full-size view restores a failed portfolio thumbnail', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    const work = {
      id: 'one',
      caption: 'Fale',
      serviceName: 'Stylizacja',
      url: '/v1/public/photos/one',
    };
    await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/public/locations/studio-y', (route) =>
      route.fulfill({
        json: {
          slug: 'studio-y',
          name: 'Studio Y',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          categories: [],
          languages: [],
          openingHours: [],
          photos: [],
          services: [],
          staff: [
            {
              id: 'ola',
              displayName: 'Ola',
              specialties: [],
              languages: [],
              prices: [],
              serviceIds: [],
              portfolio: [work],
            },
          ],
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-y');
    await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
    const thumbnail = page.getByRole('button', { name: /Ola, Fale/ });
    await thumbnail.scrollIntoViewIfNeeded();
    await expect(thumbnail).toContainText(pl.salon.photoUnavailable);
    await page.route('**' + work.url, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>',
      }),
    );
    await thumbnail.click();
    await expect(page.locator('img[src*="photos/one"]').last()).toHaveJSProperty(
      'naturalWidth',
      50,
    );
    await page.getByRole('button', { name: pl.salon.closePhoto }).click();
    await expect(thumbnail.locator('img')).toHaveJSProperty('naturalWidth', 50);
  } finally {
    app.server.close();
  }
});
