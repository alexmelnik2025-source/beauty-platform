import { mockClientMarket } from './market-fixture';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

const salon = {
  slug: 'magnolia',
  name: 'Studio Magnolia Fryzjerstwo i Pielęgnacja Włosów Naturalnych',
  addressLine: 'Aleja Komisji Edukacji Narodowej 123 lokal 45',
  city: 'Warszawa',
  postalCode: '02-797',
  latitude: 52.15,
  longitude: 21.03,
  bookable: true,
  languages: [],
  todayHours: [],
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
};
const empty = {
  items: [],
  total: 0,
  page: 1,
  pageCount: 0,
  languageCounts: {},
  specialtyCounts: {},
  openNowCount: 0,
};

async function readable(label: Locator) {
  await expect(label).toBeVisible();
  await label.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(label).toBeInViewport({ ratio: 0.99 });
  const clipped = await label.evaluate((el) =>
    [el, ...el.querySelectorAll('*')].some(
      (node) =>
        node.clientWidth > 0 &&
        (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1),
    ),
  );
  expect(clipped).toBe(false);
  await expect(label.page().locator('body')).not.toContainText(/undefined|NaN/);
}

async function press(button: Locator) {
  await readable(button);
  await expect(button).toHaveAccessibleName(/\S/);
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await button.click();
}

async function wrappedDetails(card: Locator, address: string) {
  for (const text of [salon.name, address]) {
    const label = card.getByText(text, { exact: true });
    await readable(label);
    const lines = await label.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
    expect(lines).toBeGreaterThan(1);
  }
}

async function fieldError(field: Locator, message: string) {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('! ' + message);
  const alert = field.page().getByRole('alert').filter({ hasText: message });
  await readable(alert);
  const input = (await field.boundingBox())!;
  const gap = (await alert.boundingBox())!.y - input.y - input.height;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(44);
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px with 130% text', () => {
      test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
      const t = DICTIONARIES[locale];
      test.beforeEach(async ({ page }) => {
        await page.route('**/v1/client/**', (route) => {
          throw new Error('Unmocked API request: ' + route.request().url());
        });
        await page.route('**/v1/public/shop/products?*', (route) => route.fulfill({ json: empty }));
        await page.route('**/v1/public/locations?*', (route) => {
          const query = new URL(route.request().url()).searchParams.get('q');
          return route.fulfill({
            json:
              query === 'Magnolia' ? { ...empty, items: [salon], total: 1, pageCount: 1 } : empty,
          });
        });
      });

      test('home search, list, map and no matches', async ({ page }) => {
        await mockSalonNames(page);
        await page.route('https://tile.openstreetmap.org/**', (route) =>
          route.fulfill({
            contentType: 'image/png',
            body: Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
              'base64',
            ),
          }),
        );
        await page.goto(app.url);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const search = homeWords(locale).search;
        await enlargeText(page.getByText(search, { exact: true }), width);
        await button(search).click();
        const field = page.getByRole('searchbox', { name: t.catalog.search });
        await searchFor(field, 'Magnolia');
        const card = page.getByRole('article', { name: salon.name });
        await wrappedDetails(card, salon.addressLine + ', Warszawa');
        await press(button(t.catalog.viewMap));
        await button(fill(t.catalog.marker, { name: salon.name })).click();
        await expect(page.getByRole('region', { name: salon.name, exact: true })).toBeVisible();
        await press(button(t.catalog.viewList));
        await expect(card).toBeVisible();
        await searchFor(field, 'NoSuchStudio');
        await readable(page.getByText(t.catalog.noMatch, { exact: true }));
        await expect(page.getByRole('article')).toHaveCount(0);
        await expect(page.getByRole('alert')).toHaveCount(0);
      });

      test('email and code errors, successful sign-in and favorites', async ({ page }) => {
        await mockClientMarket(page, 'su-session');
        const person = { id: 'su', email: 'client@example.test', locale };
        await page.route('**/v1/client/auth/code', (route) =>
          route.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
        );
        await page.route('**/v1/client/auth/verify', (route) =>
          route.request().postDataJSON().code === '123456'
            ? route.fulfill({ json: { person, token: 'su-session' } })
            : route.fulfill({ status: 400, json: { error: { code: 'INVALID_CODE' } } }),
        );
        await page.route('**/v1/client/me', (route) => route.fulfill({ json: person }));
        await page.route('**/v1/client/me/contact', (route) =>
          route.fulfill({ json: { email: person.email, name: 'Anna', phone: null } }),
        );
        await page.route('**/v1/client/{appointments?*,waitlist,loyalty}', (route) =>
          route.fulfill({ json: { items: [] } }),
        );
        await page.route('**/v1/client/market/favorites', (route) =>
          route.fulfill({ json: { ids: [] } }),
        );
        let saved = true;
        await page.route('**/v1/client/favorites', (route) =>
          route.fulfill({ json: { items: saved ? [salon] : [] } }),
        );
        await page.route('**/v1/client/favorites/magnolia', (route) => {
          expect(route.request().method()).toBe('DELETE');
          saved = false;
          return route.fulfill({ status: 204 });
        });
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const email = page.getByRole('textbox', { name: t.signIn.email, exact: true });
        await enlargeText(email, width);
        const send = page.getByRole('button', { name: t.signIn.sendCode, exact: true });
        await email.fill('invalid');
        await press(send);
        await fieldError(email, t.signIn.badEmail);
        await email.fill(person.email);
        await press(send);
        const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
        const confirm = page.getByRole('button', { name: t.signIn.confirm, exact: true });
        await code.fill('123455');
        await press(confirm);
        await fieldError(code, t.signIn.badCode);
        await code.fill('123456');
        await press(confirm);
        await page.getByRole('tab', { name: t.favorites.tab }).click();
        const card = page.getByRole('article', { name: salon.name });
        await wrappedDetails(card, salon.addressLine + ', 02-797 Warszawa');
        await press(card.getByRole('button', { name: t.catalog.more, exact: true }));
        await press(card.getByRole('button', { name: t.favorites.remove + ': ' + salon.name }));
        await readable(page.getByRole('status').filter({ hasText: t.favorites.empty }));
        await expect(card).toHaveCount(0);
      });
    });
  }
}
