import { expect, test, type Page } from '@playwright/test';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import { uk } from '../../mobile-business/src/locales/uk';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const path = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const s = pl.salon;

async function selectPhoto(page: Page, label: string, mimeType: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, label).click();
  await (await chooser).setFiles({ name: 'photo.' + mimeType.split('/')[1], mimeType, buffer });
}

for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
    });
    async function openSettings(page: Page) {
      await page.goto(app.url);
      await openBusinessMenu(page, pl.navigation.settings);
      const heading = page.getByRole('heading', { name: pl.navigation.settings, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(normal * 1.3, 1);
    }
    test('address error, interrupted double save and retry', async ({ page }) => {
      await openSettings(page);
      await button(page, pl.navigation.salonDetails).click();
      const address = page.getByRole('textbox', { name: s.address, exact: true });
      await address.fill('');
      const save = button(page, s.save);
      await save.click();
      await expect(address).toHaveAccessibleDescription('! ' + s.badAddress);
      await address.fill('Rynek 27');
      const original = await page.evaluate(async (path) => (await fetch(path)).json(), auditBase);
      const writes: unknown[] = [];
      await page.route(path, (route) => {
        writes.push(route.request().postDataJSON());
        return writes.length === 1
          ? route.abort('connectionreset')
          : route.fulfill({ json: { ...original, addressLine: 'Rynek 27', version: 2 } });
      });
      await save.evaluate((node: HTMLElement) => {
        node.click();
        node.click();
      });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(address).toHaveValue('Rynek 27');
      expect(writes).toHaveLength(1);
      await save.click();
      await expect(page.getByText(s.saved, { exact: true })).toBeVisible();
      expect(writes).toEqual(Array(2).fill({ addressLine: 'Rynek 27', version: 1 }));
    });
    test('hours checklist opens the weekly schedule with an error at the affected day', async ({
      page,
    }) => {
      await page.route(path + '/photos/profile', (route) =>
        route.fulfill({ json: { hours: false } }),
      );
      await page.route(path + '/staff/staff/working-hours', (route) =>
        route.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
      );
      await page.route(path + '/staff/staff/time-off', (route) => route.fulfill({ json: [] }));
      await openSettings(page);
      await button(page, pl.setup.todoLabel + ' · ' + pl.salonProfile.hours).click();
      await button(page, 'Anna').click();
      await button(page, pl.schedule.editWeek).click();
      const monday = page.getByRole('textbox', { name: 'poniedziałek', exact: true });
      await monday.fill('18:00–09:00');
      await button(page, pl.schedule.saveWeek).click();
      await expect(monday).toHaveAccessibleDescription(
        '! ' + pl.schedule.badHours.replace('{day}', 'poniedziałek'),
      );
    });
    test('replaces standard coffee with a custom drink and retries only its photo', async ({
      page,
    }) => {
      let patches = 0;
      let uploads = 0;
      let menu = [{ id: 'coffee', name: 'Kawa', photoUrl: null }];
      await page.route(path, async (route) => {
        if (route.request().method() === 'PATCH') {
          patches++;
          expect(route.request().postDataJSON().drinkMenu).toEqual([{ name: 'Matcha' }]);
          menu = [{ id: 'matcha', name: 'Matcha', photoUrl: null }];
        }
        // The shared audit fixture owns the other location fields.
        const base = await page.evaluate(
          async () => (await (await fetch('/v1/organizations/org/locations')).json())[0],
        );
        return route.fulfill({
          json: { ...base, askDrink: true, drinkMenu: menu, version: patches + 1 },
        });
      });
      await page.route(path + '/photos/drinks/matcha', (route) => {
        expect(route.request().headers()['content-type']).toBe('image/jpeg');
        if (++uploads === 1) return route.abort('connectionreset');
        return route.fulfill({ json: { url: '/v1/public/photos/matcha' } });
      });
      await openSettings(page);
      await button(page, s.questions).click();
      await button(page, s.photoRemove + ' · Kawa').click();
      await button(page, s.photoRemoveYes).click();
      await button(page, s.addDrink).click();
      const field = page.getByRole('textbox', { name: s.drinkName + ' 1' });
      await button(page, s.save).click();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await field.fill('Matcha');
      const jpeg = await page.evaluate(
        () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]!,
      );
      await selectPhoto(page, s.photoAdd + ' · Matcha', 'image/jpeg', Buffer.from(jpeg, 'base64'));
      await expect(button(page, s.changeDrinkPhoto + ' · Matcha')).toBeVisible();
      await button(page, s.save).click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
        pl.offline.title,
      );
      await expect(field).toHaveValue('Matcha');
      await button(page, s.save).click();
      await expect(page.getByText(s.saved, { exact: true })).toBeVisible();
      expect(patches).toBe(1);
      expect(uploads).toBe(2);
    });
    test('gallery rejects unusable files and retries the remaining selection', async ({ page }) => {
      const ids: string[] = [];
      let uploads = 0;
      await page.route(path + '/photos', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: [] });
        if (++uploads === 2) return route.abort('connectionreset');
        const id = 'photo-' + uploads;
        ids.push(id);
        return route.fulfill({ json: { id, url: '/photo/' + id } });
      });
      await openSettings(page);
      await button(page, pl.salonProfile.addPhotos).click();
      await expect(page.getByText(s.photosNone, { exact: true })).toBeVisible();
      const add = button(page, s.photoAdd);
      const bounds = await add.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      await selectPhoto(
        page,
        s.photoAdd,
        'image/gif',
        Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      );
      await expect(page.getByRole('alert')).toHaveText(s.photoBadType);
      await selectPhoto(page, s.photoAdd, 'image/png', Buffer.alloc(3 * 1024 * 1024 + 1));
      await expect(page.getByRole('alert')).toHaveText(s.photoTooLarge);
      expect(uploads).toBe(0);
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==',
        'base64',
      );
      await selectPhoto(page, s.photoAdd, 'image/png', png);
      await expect(page.getByText(s.photoAdded, { exact: true })).toBeVisible();
      await selectPhoto(page, s.photoAdd, 'image/png', png);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
      const second = s.photo.replace('{n}', '2');
      let order: string[] = [];
      await page.route(path + '/photos/order', (route) => {
        order = route.request().postDataJSON().ids;
        return route.fulfill({ status: 204 });
      });
      await button(page, pl.salonProfile.setCover + ' · ' + second).click();
      await expect(
        page.getByRole('img', { name: s.photo.replace('{n}', '1'), exact: true }),
      ).toHaveAttribute('src', /photo-3$/);
      expect(order).toEqual([ids[1], ids[0]]);
      expect(uploads).toBe(3);
    });
  });
}
for (const [locale, t] of [
  ['en', en],
  ['uk', uk],
  ['ru', ru],
] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated salon fields, drinks and empty gallery', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(path + '/photos', (route) => route.fulfill({ json: [] }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(page, t.navigation.settings).click();
      await button(page, t.navigation.salonDetails).click();
      await expect(page.getByRole('textbox', { name: t.salon.address, exact: true })).toBeVisible();
      const back = button(page, '‹ ' + t.navigation.settings);
      await back.click();
      await button(page, t.salon.questions).click();
      await expect(page.getByLabel(t.salon.askDrink, { exact: true })).toBeVisible();
      await back.click();
      await button(page, t.salonProfile.addPhotos).click();
      await expect(page.getByText(t.salon.photosNone, { exact: true })).toBeVisible();
    });
  });
}
