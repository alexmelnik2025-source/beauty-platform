import { openClientTab } from './client-tabs';
import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const w = pl.wishStep;
const serviceId = 'e3aa0100-0000-4000-8000-000000000001';
const service = {
  id: serviceId,
  name: 'Strzyżenie',
  wishPhotos: true,
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const salon = { slug: 'studio', name: 'Studio', city: 'Warszawa', addressLine: 'Prosta 5' };
const wishQuestions = { mood: true, drinks: ['tea'], note: true };
const staff = { id: 'ola', displayName: 'Ola', serviceIds: [serviceId], languages: [], prices: [] };
const location = '**/v1/public/locations/studio';
const photosUrl = '**/v1/public/holds/held/photos';
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>';
const photo = (id: string) => ({ id, url: '/v1/public/photos/' + id });

function slot() {
  const start = new Date(Date.now() + 86400000).toISOString();
  return { start, date: start.slice(0, 10), time: '10:00', staffIds: [staff.id] };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
  await page.route('**/v1/public/locations?*', (r) =>
    r.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 50 } }),
  );
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { name: null, phone: null } }),
  );
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'client@example.com', locale: 'pl' } }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 0, salons: 0, spent: [] } }),
  );
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/public/photos/*', (r) =>
    r.fulfill({ contentType: 'image/svg+xml', body: image }),
  );
});

for (const width of [320, 1280]) {
  test(
    'photo errors stay beside the picker and a lost deletion reconciles the gallery at ' + width,
    async ({ page }) => {
      const held = slot();
      await page.route(location, (r) =>
        r.fulfill({
          json: {
            ...salon,
            services: [service],
            staff: [staff],
            wishQuestions,
            currency: 'PLN',
            timezone: 'Europe/Warsaw',
          },
        }),
      );
      await page.route(location + '/availability?*', (r) => r.fulfill({ json: { slots: [held] } }));
      await page.route(location + '/holds', (r) =>
        r.fulfill({
          json: {
            ...held,
            holdId: 'held',
            holdToken: 'example',
            serviceName: service.name,
            staffName: staff.displayName,
            priceGrosze: 7000,
            currency: 'PLN',
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          },
        }),
      );

      const first = photo('original');
      const second = photo('from-another-device');
      let items = [first];
      let posts = 0;
      let deletes = 0;
      await page.route(photosUrl, (r) => {
        if (r.request().method() === 'POST') posts++;
        return r.fulfill({ json: { items } });
      });
      await page.route(photosUrl + '/original', (r) => {
        deletes++;
        items = [second];
        return r.abort('connectionreset');
      });
      await page.goto(app.url + '/b/studio?service=' + serviceId);
      const time = page.getByRole('button', { name: held.time, exact: true });
      await enlargeText(time.getByText(held.time, { exact: true }));
      await page.setViewportSize({ width, height: 844 });
      await time.click();
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByLabel(pl.book.name, { exact: true }).fill('Anna Nowak');
      await page.getByLabel(pl.book.phone, { exact: true }).fill('600100200');
      await button(pl.book.next).click();
      const wishes = page.getByTestId('summary-wishes');
      await wishes.click();
      const note = page.getByRole('textbox', { name: w.noteQ });
      await note.fill('Bez perfum');
      await button(w.photosQ).click();
      const photos = page.getByRole('region', { name: w.photosQ });
      const add = photos.getByRole('button', { name: w.photosAdd });
      for (const [file, message] of [
        [
          {
            name: 'wrong.gif',
            mimeType: 'image/gif',
            buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
          },
          w.photosBadType,
        ],
        [
          { name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(3 * 1024 * 1024 + 1) },
          w.photosTooLarge,
        ],
      ] as const) {
        const chooser = page.waitForEvent('filechooser');
        await add.click();
        await (await chooser).setFiles(file);
        await expect(photos.getByRole('alert')).toContainText(message);
        await button(pl.book.next).click();
        await expect(note).toHaveCount(0);
        await wishes.click();
        await expect(note).toHaveValue('Bez perfum');
      }
      expect(posts).toBe(0);
      const remove = photos.getByRole('button', { name: 'Usuń: Twoje zdjęcie 1' });
      const box = await remove.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await remove.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      const retry = photos.getByRole('button', { name: pl.retry });
      await expect(photos.getByRole('alert').filter({ hasText: pl.error.network })).toBeVisible();
      await retry.click();
      await expect(photos.locator('img[src$="/from-another-device"]')).toBeVisible();
      await expect(photos.locator('img[src$="/original"]')).toHaveCount(0);
      await expect(note).toHaveValue('Bez perfum');
      expect(deletes).toBe(1);
    },
  );
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test(
    'visit shows the current photos after a lost delete response in ' + locale,
    async ({ page }) => {
      const t = DICTIONARIES[locale];
      const visit = {
        ...slot(),
        id: 'lv',
        status: 'confirmed',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        salon,
        service,
        staff,
        canChangeWishes: true,
        wishQuestions,
        wishes: { mood: null, drink: null, note: null },
        coupons: [],
        discountGrosze: 0,
      };
      const card = '**/v1/client/appointments/lv';
      await page.route('**/v1/client/me', (r) =>
        r.fulfill({ json: { email: 'lv@example.test', locale } }),
      );
      await page.route('**/v1/client/appointments?scope=upcoming', (r) =>
        r.fulfill({ json: { items: [visit] } }),
      );
      await page.route(card, (r) => r.fulfill({ json: visit }));
      await page.route(card + '/products', (r) =>
        r.fulfill({
          json: {
            currency: 'PLN',
            reservations: [],
            available: [],
            canChange: false,
            totalGrosze: 0,
          },
        }),
      );
      let items = [photo('first'), photo('second')];
      let deletes = 0;
      await page.route(card + '/photos', (r) => r.fulfill({ json: { items } }));
      await page.route(card + '/photos/first', (r) => {
        deletes++;
        // Both photos have already been removed when the client reconciles.
        items = [];
        return r.abort('connectionreset');
      });
      await page.goto(app.url);
      await openClientTab(page, 'visits');
      await page
        .getByRole('button', {
          name: visit.time + ' ' + service.name + ', ' + salon.name,
          exact: true,
        })
        .click();
      const photos = page.getByRole('region', { name: t.wishStep.photosQ });
      const alt = fill(t.wishStep.photoAlt, { n: '1' });
      await photos
        .getByRole('button', { name: t.wishStep.photosRemove + ': ' + alt, exact: true })
        .click();
      await expect(photos.getByRole('alert')).toHaveText(t.error.network);
      await photos.getByRole('button', { name: t.retry, exact: true }).click();
      await expect(photos).toHaveCount(0);
      expect(deletes).toBe(1);
    },
  );
}
