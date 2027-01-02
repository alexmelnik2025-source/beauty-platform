import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { mockBookingAccount } from './booking-account';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(target: Locator, button = false) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(target.page().viewportSize()!.width + 1);
  if (button) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  expect(
    await target.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    ),
  ).toBe(true);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    const w = t.wishStep;
    test(`BB ${locale} ${width}px: photo errors, wishes and salon QR at 130%`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const { path, service, staff } = await mockBookingSteps(page);
      await mockBookingAccount(page, locale);
      await page.route('**/v1/public/locations?*', (r) =>
        r.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 50 } }),
      );
      const drink = 'Latte macchiato z mlekiem bez laktozy';
      const salon = {
        slug: 'studio-nz',
        name: 'Studio BB',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        openingHours: [],
        todayHours: { date: '2027-01-12', intervals: [] },
        services: [{ ...service, wishPhotos: true }],
        staff: [
          {
            ...staff,
            portfolio: [
              { id: 'p', url: '/v1/public/photos/p', caption: 'Bob', serviceName: service.name },
            ],
          },
        ],
        photos: [],
        wishQuestions: {
          mood: true,
          note: true,
          drinks: [],
          drinkMenu: [{ id: 'latte', name: drink, photoUrl: null }],
        },
      };
      await page.route('**/v1/public/locations/studio-nz', (r) => r.fulfill({ json: salon }));
      await page.route('**/v1/public/photos/p', (r) => r.abort());
      let loads = 0,
        posts = 0;
      await page.route('**/v1/public/holds/nz/photos', (r) => {
        if (r.request().method() === 'POST') {
          posts++;
          return r.fulfill({ status: 413, json: {} });
        }
        return ++loads === 1 ? r.abort() : r.fulfill({ json: { items: [] } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const url = app.url + path.replace('/pl/', `/${locale}/`);
      await page.goto(url);
      await button('11:00').click();
      await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
      await page.getByLabel(t.book.phone, { exact: true }).fill('600100200');
      await button(t.book.next).click();
      await page.getByTestId('summary-wishes').click();
      await enlargeText(button(w.photosQ).getByText(w.photosQ), width);
      await button(w.photosQ).click();
      const photos = page.getByRole('region', { name: w.photosQ });
      const alert = photos.getByRole('alert');
      await expect(alert).toHaveText(t.error.network);
      await fits(photos.getByRole('button', { name: t.retry }), true);
      await photos.getByRole('button', { name: t.retry }).click();
      await fits(button(w.photosAdd), true);
      await expect(photos.getByRole('img')).toHaveCount(0);
      const png = await page.evaluate(
        () => document.createElement('canvas').toDataURL().split(',')[1]!,
      );
      const pick = async (buffer: Buffer) => {
        const chooser = page.waitForEvent('filechooser');
        await button(w.photosAdd).click();
        await (await chooser).setFiles({ name: 'one.png', mimeType: 'image/png', buffer });
      };
      await pick(Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(3 * 1024 * 1024)]));
      await expect(alert).toContainText(w.photosTooLarge);
      expect(posts).toBe(0);
      await fits(photos.getByRole('img', { name: fill(w.photoAlt, { n: '1' }) }));
      await page.evaluate(() => {
        const original = URL.createObjectURL;
        URL.createObjectURL = () => {
          URL.createObjectURL = original;
          throw new DOMException('Denied', 'NotAllowedError');
        };
      });
      await pick(Buffer.from(png, 'base64'));
      await expect(alert).toContainText(w.photosNoAccess);
      await fits(alert);
      await expect(photos.getByRole('img')).toHaveCount(0);
      await pick(Buffer.from(png, 'base64'));
      await expect(alert).toContainText(w.photosTooLarge);
      expect(posts).toBe(1);
      await fits(button(drink), true);
      await fits(button(w.bookingMood.quiet), true);
      const note = page.getByRole('textbox', { name: w.noteQ });
      await fits(note);
      await note.fill('Bob');
      await button(w.bookingMood.quiet).click();
      await button(drink).click();
      // An open photo picker is not closed by the last answer.
      await expect(photos).toBeVisible();
      await button(t.book.next).click();
      await expect(page.getByRole('heading', { name: t.book.summary })).toBeVisible();
      await page.goto(url.split('?')[0]!);
      const about = page.getByRole('tab', { name: t.salon.about, exact: true });
      await enlargeText(about.getByText(t.salon.about), width);
      await expect(page.getByRole('img', { name: salon.name })).toHaveCount(0);
      await about.click();
      const work = button('Ola, Bob, Strzyżenie, 1/1');
      await work.scrollIntoViewIfNeeded();
      await expect(work).toContainText(t.salon.photoUnavailable);
      await fits(work, true);
      await fits(button(t.salon.qrShow), true);
      await button(t.salon.qrShow).click();
      const qr = page.getByRole('img', { name: t.salon.qrAlt, exact: true });
      await fits(qr);
      const box = (await qr.boundingBox())!;
      expect(box.width).toBeCloseTo(box.height, 0);
      await expect(qr.locator('svg path')).toHaveAttribute('d', /^M/);
      await button(t.salon.qrHide).click();
      await expect(qr).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(/undefined|NaN|wishStep\.|salon\.qr/);
    });
  }
