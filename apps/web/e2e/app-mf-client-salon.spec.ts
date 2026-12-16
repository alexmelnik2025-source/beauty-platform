import { expect, test, type Locator, type Page } from '@playwright/test';
import { en } from '../../mobile-client/src/locales/en';
import { pl } from '../../mobile-client/src/locales/pl';
import { ru } from '../../mobile-client/src/locales/ru';
import { uk } from '../../mobile-client/src/locales/uk';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
});

const endpoint = '**/v1/public/locations/studio-mf';
const salon = {
  slug: 'studio-mf',
  name: 'Studio Pięknych Długich Fryzur MF',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  categories: [],
  languages: [],
  staff: [],
  services: [],
  photos: [],
  openingHours: [],
  todayHours: { date: '2026-12-05', intervals: [] },
};
const photo = (id: string) => ({ id, url: '/v1/public/photos/' + id });
const product = {
  id: 'cream',
  name: 'Krem nawilżający do codziennej pielęgnacji skóry',
  priceGrosze: 2500,
  available: true,
};
const service = {
  id: 'cut',
  name: 'Strzyżenie i modelowanie bardzo długich włosów',
  durationMinutes: 45,
  priceGrosze: 4500,
  priceFromGrosze: 4500,
  priceToGrosze: 4500,
  photoUrl: photo('cut').url,
};
async function enlarge(page: Page) {
  await page.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const prop of ['font-size', 'line-height']) {
          const value = rule.style.getPropertyValue(prop);
          if (value.endsWith('px')) rule.style.setProperty(prop, parseFloat(value) * 1.3 + 'px');
        }
      }
  });
}
async function touchTarget(button: Locator) {
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}
for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 } });
    test('retry and empty salon', async ({ page }) => {
      let reads = 0;
      await page.route(endpoint, (r) =>
        ++reads === 1 ? r.abort('failed') : r.fulfill({ json: salon }),
      );
      await page.route(endpoint + '/products', (r) =>
        r.fulfill({ json: { currency: 'PLN', products: [] } }),
      );
      await page.goto(app.url + '/pl/b/studio-mf');
      const retry = page.getByRole('button', { name: pl.retry });
      await touchTarget(retry);
      await enlarge(page);
      await retry.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(page.getByText(pl.salon.noServices)).toBeVisible();
      expect(reads).toBe(2);
      await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
      await expect(page.getByTestId('salon-open-status')).toHaveAccessibleName(pl.salon.closedNow);
      await expect(page.getByRole('img')).toHaveCount(0);
      await page.getByRole('button', { name: pl.shop.title, exact: true }).click();
      await expect(page.getByText(pl.shop.empty)).toBeVisible();
    });
    test('opening minute, galleries and salon delivery terms', async ({ page }) => {
      await page.clock.install({ time: new Date('2026-12-05T08:59:50Z') });
      await page.clock.pauseAt(new Date('2026-12-05T08:59:58Z'));
      const multiple = width === 320;
      await page.route(endpoint, (r) =>
        r.fulfill({
          json: {
            ...salon,
            services: [service],
            photos: multiple ? [photo('cover'), photo('broken'), photo('room')] : [photo('cover')],
            staff: [
              {
                id: 'ola',
                displayName: 'Ola',
                languages: [],
                specialties: [],
                prices: [],
                serviceIds: ['cut'],
                portfolio: [{ ...photo('work'), caption: 'Fale', serviceName: 'Stylizacja' }],
              },
            ],
            todayHours: { date: '2026-12-05', intervals: [{ start: '10:00', end: '18:00' }] },
          },
        }),
      );
      await page.route(endpoint + '/products', (r) =>
        r.fulfill({
          json: {
            currency: 'PLN',
            fulfillment: multiple ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
            shippingPriceGrosze: 1000,
            products: [product],
          },
        }),
      );
      await page.route('**/v1/public/photos/*', (r) =>
        r.request().url().endsWith('/broken')
          ? r.fulfill({ status: 404 })
          : r.fulfill({
              contentType: 'image/svg+xml',
              body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>',
            }),
      );
      await page.goto(app.url + '/pl/b/studio-mf');
      const cut = page.getByRole('button', { name: service.name, exact: true });
      await touchTarget(cut);
      await enlarge(page);
      await expect(cut.locator('img')).toHaveAttribute('src', /\/cut$/);
      await page.getByRole('tab', { name: pl.salon.about, exact: true }).click();
      const status = page.getByTestId('salon-open-status');
      await expect(status).toHaveAccessibleName('Zamknięte · otwarcie o 10:00');
      await page.clock.runFor(2000);
      await expect(status).toHaveAccessibleName('Otwarte · do 18:00');
      const cover = page.getByRole('img', { name: salon.name, exact: true });
      await cover.scrollIntoViewIfNeeded();
      await expect(cover.locator('img')).toHaveAttribute('src', /\/cover$/);
      if (multiple) {
        const last = page.getByRole('img', { name: salon.name + ', 3/3' });
        await last.scrollIntoViewIfNeeded();
        await expect(last.locator('img')).toHaveAttribute('src', /\/room$/);
        await expect(page.getByRole('img', { name: salon.name + ', 2/3' })).toHaveCount(0);
      }
      await page.getByRole('button', { name: 'Ola, Fale, Stylizacja, 1/1' }).click();
      await expect(page.getByText('Fale · Stylizacja · 1/1')).toBeVisible();
      await page.getByRole('button', { name: pl.salon.closePhoto }).click();
      await page.getByRole('button', { name: pl.shop.title, exact: true }).click();
      await page.getByRole('button', { name: new RegExp(product.name) }).click();
      await expect(page.getByRole('heading', { name: product.name })).toBeVisible();
      await expect(page.getByRole('button', { name: /Dostawa kurierem/ })).toHaveCount(
        multiple ? 1 : 0,
      );
      await expect(
        page.getByRole('button', { name: new RegExp(pl.shop.bookAndPickUp) }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
for (const [locale, t] of Object.entries({ en, uk, ru })) {
  test.describe(locale, () => {
    test.use({ locale });
    test('renders translated salon labels', async ({ page }) => {
      await page.route(endpoint, (r) => r.fulfill({ json: salon }));
      await page.goto(app.url + '/' + locale + '/b/studio-mf');
      await expect(page.getByText(t.salon.noServices)).toBeVisible();
      await page.getByRole('tab', { name: t.salon.about, exact: true }).click();
      await expect(page.getByTestId('salon-open-status')).toHaveAccessibleName(t.salon.closedNow);
    });
  });
}
