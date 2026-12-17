import { mockBookingAccount } from './booking-account';
import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-client/src/locales/pl';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
const path = '/v1/public/photos/';
const work = (id: string) => ({ id, caption: id, serviceName: 'Strzyżenie', url: path + id });
const staff = {
  id: 'ola',
  displayName: 'Ola',
  specialties: [],
  languages: [],
  prices: [],
  serviceIds: ['cut'],
};
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  categoryId: null,
  durationMinutes: 30,
  priceGrosze: 6000,
  priceFromGrosze: 6000,
  priceToGrosze: 6000,
};
const salon = {
  slug: 'salon-ke',
  name: 'Studio KE',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  categories: [],
  languages: [],
  openingHours: [],
  todayHours: { date: '2026-12-04', intervals: [] },
  services: [service],
  staff: [staff],
  photos: [],
};
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
});
for (const width of [320, 1280]) {
  test(`photos, navigation and failed image at ${width}px and 130% text`, async ({ page }) => {
    await mockBookingAccount(page);
    await page.setViewportSize({ width, height: 844 });
    const requests: string[] = [];
    await page.route('**/v1/public/photos/*', (r) => {
      const id = new URL(r.request().url()).pathname.split('/').pop()!;
      requests.push(id);
      return id === 'broken'
        ? r.fulfill({ status: 404 })
        : r.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>',
          });
    });
    await page.route('**/v1/public/locations/salon-ke', (r) =>
      r.fulfill({
        json: {
          ...salon,
          staff: [
            { ...staff, portfolio: [work('Fale'), work('broken')] },
            { ...staff, id: 'ewa', displayName: 'Ewa' },
          ],
          services: [{ ...service, photoUrl: path + 'cut' }],
          photos: [work('cover'), work('room')],
        },
      }),
    );
    await page.goto(app.url + '/pl/b/salon-ke');
    const book = page.getByRole('button', { name: service.name, exact: true });
    await expect(book).toBeVisible();
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (rule instanceof CSSStyleRule)
            for (const prop of ['font-size', 'line-height']) {
              const value = rule.style.getPropertyValue(prop);
              if (value.endsWith('px'))
                rule.style.setProperty(prop, parseFloat(value) * 1.3 + 'px');
            }
        }
    });
    await expect.poll(() => requests.includes('cut')).toBe(true);
    await expect.poll(() => requests.includes('cover')).toBe(true);
    await expect(page.getByRole('img', { name: salon.name, exact: true })).toBeInViewport();
    await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
    const gallery = page.getByRole('img', { name: salon.name, exact: true });
    await gallery.first().scrollIntoViewIfNeeded();
    await expect(gallery.first().locator('img')).toHaveAttribute('src', /\/cover$/);
    await page.getByRole('button', { name: 'Ola, Fale, Strzyżenie, 1/2' }).click();
    await expect(page.getByText('Fale · Strzyżenie · 1/2')).toBeVisible();
    await page.getByRole('button', { name: pl.salon.nextPhoto }).click();
    await expect(page.getByText(pl.salon.photoUnavailable)).toBeVisible();
    await page.getByRole('button', { name: pl.salon.previousPhoto }).click();
    await expect(page.getByText('Fale · Strzyżenie · 1/2')).toBeVisible();
    await page.getByRole('button', { name: pl.salon.closePhoto }).click();
    await expect(page.getByRole('button', { name: pl.salon.closePhoto })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('button', { name: pl.salon.book, exact: true }).click();
    const bookingService = page.getByRole('button', { name: /^Strzyżenie,/ });
    await expect(bookingService.locator('img')).toHaveAttribute('src', /\/cut$/);
    await bookingService.click();
    await expect(page.getByRole('heading', { name: pl.book.chooseMaster })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ola, Fale, Strzyżenie, 1/2' })).toBeVisible();
  });
}
test('salon and specialist without photos keep their usual booking controls', async ({ page }) => {
  await page.route('**/v1/public/locations/salon-ke', (r) => r.fulfill({ json: salon }));
  await page.goto(app.url + '/pl/b/salon-ke');
  await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
  await expect(page.getByText(staff.displayName, { exact: true })).toBeVisible();
  await expect(page.getByText(pl.salon.portfolio)).toHaveCount(0);
  await expect(page.getByRole('img')).toHaveCount(0);
  await expect(page.getByRole('button', { name: service.name, exact: true })).toBeEnabled();
});
