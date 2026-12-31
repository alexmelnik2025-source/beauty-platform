import { mockSalonCountries } from './location-countries';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type Route } from '@playwright/test';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

for (const [locale, t] of [
  ['pl', pl],
  ['en', en],
] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true });
    test('a pending create locks the submitted settings and preserves them after disconnect', async ({
      page,
    }) => {
      await seedBusinessLocale(page);
      await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await page.route('**/v1/auth/refresh', (route) =>
        route.fulfill({ json: { accessToken: 'test' } }),
      );
      let organizations = 0;
      await page.route('**/v1/me', (route) =>
        route.fulfill({
          json: {
            user: { id: 'owner' },
            organizations: organizations ? [{ id: 'org', name: 'Studio', role: 'owner' }] : [],
          },
        }),
      );
      await page.route('**/v1/organizations', (route) => {
        organizations++;
        return route.fulfill({ json: { id: 'org', name: 'Studio' } });
      });
      const requests: Route[] = [];
      await page.route('**/v1/organizations/org/locations', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: [] });
        requests.push(route);
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await mockSalonCountries(page);
      await page.goto(app.url);
      await button(t.salons.create).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await field(t.newSalon.orgName).fill('Studio');
      await field(t.salon.address).fill('Rynek 2');
      await field(t.salon.city).fill('Warszawa');
      await field(t.salon.postalCode).fill('00123');
      await button(t.newSalon.create).evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await expect.poll(() => requests.length).toBe(1);
      const currency = button(t.salon.choiceChange + ': ' + t.salonCountry.location);
      await expect(currency).toBeDisabled();
      await expect(button(t.salon.choiceChange + ': ' + t.salonCountry.zone)).toBeDisabled();
      await requests[0]!.abort('connectionreset');
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        t.offline.title,
      );
      await expect(currency).toBeEnabled();
      await expect(field(t.salon.postalCode)).toHaveValue('00123');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await button(t.newSalon.create).click();
      await expect.poll(() => requests.length).toBe(2);
      expect(requests[1]!.request().postDataJSON()).toEqual(requests[0]!.request().postDataJSON());
      expect(organizations).toBe(1);
      await requests[1]!.abort('connectionreset');
    });
  });
}

test.describe('salon gallery', () => {
  test.use({ locale: 'en', viewport: { width: 320, height: 740 }, isMobile: true });
  test('retrying a rejected upload only sends as many files as still fit', async ({ page }) => {
    const location = {
      id: 'loc',
      name: 'Studio',
      city: 'Warszawa',
      addressLine: 'Rynek 2',
      postalCode: '00-123',
      version: 1,
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
    };
    const base = '/v1/organizations/org/locations';
    const replies: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'test' },
      '/v1/me': {
        user: { id: 'u' },
        organizations: [{ id: 'org', role: 'owner', name: 'Studio' }],
      },
      [base]: [location],
      [base + '/loc']: location,
      [base + '/loc/calendar']: { location, staff: [], appointments: [] },
    };
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0xkAAAAASUVORK5CYII=',
      'base64',
    );
    const photo = (id: number) => ({ id: String(id), url: '/image.png' });
    let posts = 0;
    await seedBusinessLocale(page);
    await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
    await page.route('**/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === base + '/loc/photos') {
        if (route.request().method() === 'GET')
          return route.fulfill({ json: Array.from({ length: 8 }, (_, i) => photo(i)) });
        posts++;
        if (posts === 1) return route.fulfill({ status: 413, json: {} });
        return route.fulfill({ json: photo(6 + posts) });
      }
      return Object.hasOwn(replies, path)
        ? route.fulfill({ json: replies[path] })
        : route.fulfill({ status: 404, json: {} });
    });
    await page.route('**/image.png', (route) =>
      route.fulfill({ body: png, contentType: 'image/png' }),
    );
    await page.goto(app.url);
    await page.getByRole('tab', { name: en.navigation.more, exact: true }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(en.navigation.settings).click();
    await button(en.salon.photos).click();
    const add = button(en.salon.photoAdd);
    async function select(names: string[]) {
      const choosing = page.waitForEvent('filechooser');
      await add.click();
      await (
        await choosing
      ).setFiles(names.map((name) => ({ name, mimeType: 'image/png', buffer: png })));
    }
    await select(['large.png']);
    await expect(page.getByRole('alert')).toHaveText(en.salon.photoTooLarge);
    await select(['one.png', 'two.png', 'three.png']);
    await expect(page.getByText(en.salon.photosFull)).toBeVisible();
    await expect(add).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(posts).toBe(3);
  });
});

test.describe('switching salons', () => {
  test.use({ locale: 'pl', viewport: { width: 320, height: 740 }, isMobile: true });
  test('a late photo list stays with its salon after a language change', async ({ page }) => {
    const locations = ['First', 'Second'].map((id) => ({
      id,
      name: id,
      city: 'Warszawa',
      addressLine: 'Rynek 2',
      postalCode: '00-123',
      version: 1,
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
    }));
    const base = '/v1/organizations/org/locations';
    let firstRead: Route | undefined;
    await seedBusinessLocale(page);
    await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
    await page.route('**/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/v1/auth/refresh') return route.fulfill({ json: { accessToken: 'test' } });
      if (path === '/v1/me')
        return route.fulfill({
          json: {
            user: { id: 'u' },
            organizations: [{ id: 'org', role: 'owner', name: 'Studio' }],
          },
        });
      if (path === '/v1/auth/logout') return route.fulfill({ status: 204 });
      if (path === base) return route.fulfill({ json: locations });
      const location = locations.find((item) => path.startsWith(base + '/' + item.id));
      if (location) {
        if (path.endsWith('/calendar'))
          return route.fulfill({ json: { location, staff: [], appointments: [] } });
        if (path.endsWith('/photos')) {
          if (location.id === 'First') {
            firstRead = route;
            return;
          }
          return route.fulfill({ json: [] });
        }
        if (path === base + '/' + location.id) return route.fulfill({ json: location });
      }
      return route.fulfill({ status: 404, json: {} });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(app.url);
    await button('First').click();
    await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
    await button(pl.language + ': Polski').click();
    await button('EN · English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await button(en.navigation.settings).click();
    await button(en.salon.photos).click();
    await expect.poll(() => !!firstRead).toBe(true);
    await button('‹ ' + en.navigation.settings).click();
    await button(en.salon.back).click();
    await button(en.changeSalon).click();
    await button('Second').click();
    await page.getByRole('tab', { name: en.navigation.more, exact: true }).click();
    await button(en.navigation.settings).click();
    await button(en.salon.photos).click();
    const empty = page.getByText(en.salon.photosNone, { exact: true });
    await expect(empty).toBeVisible();
    await firstRead!.fulfill({ json: [{ id: 'old', url: '/old.png' }] });
    await expect(empty).toBeVisible();
    await button('‹ ' + en.navigation.settings).click();
    await button(en.salon.back).click();
    await button(en.signOut).click();
    await expect(page.getByRole('textbox', { name: en.signIn.contact })).toBeVisible();
  });
});
