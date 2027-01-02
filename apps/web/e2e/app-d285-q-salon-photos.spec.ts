import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, locale: 'pl-PL' });

const caption = 'Koloryzacja i modelowanie włosów '.repeat(6).trim();
const portfolio = [caption, 'Fale'].map((text, i) => ({
  id: String(i),
  caption: text,
  serviceName: 'Stylizacja',
  url: '/v1/public/photos/' + i,
}));

test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/public/photos/0', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>',
    }),
  );
  await page.route('**/v1/public/locations/studio-q', (r) =>
    r.fulfill({
      json: {
        slug: 'studio-q',
        name: 'Studio Q',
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
            portfolio,
          },
        ],
      },
    }),
  );
  await page.goto(app.url + '/pl/b/studio-q');
  await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
});

test('a long caption leaves room for the photo and navigation at 200%', async ({ page }) => {
  await page.getByRole('button', { name: /Ola, Koloryzacja/ }).click();
  const next = page.getByRole('button', { name: pl.salon.nextPhoto });
  await expect(next).toBeVisible();
  await expect(page.getByRole('img', { name: caption })).toBeVisible();
  await expect(page.getByRole('img', { name: caption })).toBeInViewport();
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.click();
  await expect(page.getByText('Fale · Stylizacja · 2/2')).toBeVisible();
  await page.getByRole('button', { name: pl.salon.closePhoto }).click();
});

test('the unavailable thumbnail message fits at 200%', async ({ page }) => {
  // A photo is asked for only when its place is on the screen.
  await page.getByText('Fale', { exact: true }).scrollIntoViewIfNeeded();
  const message = page.getByText(pl.salon.photoUnavailable);
  await message.scrollIntoViewIfNeeded();
  await expect(message).toBeInViewport({ ratio: 1 });
});
