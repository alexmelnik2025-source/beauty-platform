import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

const empty = {
  items: [],
  total: 0,
  page: 1,
  pageCount: 0,
  openNowCount: 0,
  languageCounts: {},
  specialtyCounts: { barber: 1 },
};
const salon = {
  slug: 'lx',
  name: 'Studio Łódź',
  addressLine: 'Długa 2',
  postalCode: '90-001',
  city: 'Łódź',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  bookable: true,
  languages: [],
  todayHours: [],
  distanceKm: null,
  priceFromGrosze: 9000,
  rating: null,
};
const service = {
  id: 'cut',
  name: 'Cięcie LX',
  durationMinutes: 30,
  priceGrosze: 9000,
  priceFromGrosze: 9000,
  priceToGrosze: 9000,
};
const staff = {
  id: 'ola',
  displayName: 'Ola',
  serviceIds: ['cut'],
  languages: [],
  specialties: [],
  prices: [],
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 840 }, isMobile: true });

async function scale(page: Page, sample: Locator, width: number) {
  await enlargeText(sample);
  await page.setViewportSize({ width, height: 840 });
}

async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of locale === 'pl' ? [320, 1280] : [320]) {
    test.describe(`${locale} ${width}px`, () => {
      test.use({ locale });
      test('empty catalogue and filtered search survive denied location and a network retry', async ({
        page,
      }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'geolocation', { value: undefined }),
        );
        let reads = 0;
        await mockSalonNames(page);
        await page.route('**/v1/public/locations?*', (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (params.get('q') === 'Łódź' && params.get('specialty') === 'barber') {
            if (++reads === 1) return route.abort('internetdisconnected');
          }
          return route.fulfill({ json: empty });
        });
        await page.goto(app.url);
        await scale(page, page.getByText(homeWords(locale).search), width);
        await button(homeWords(locale).search).click();
        await expect(button(t.catalog.viewMap)).toBeVisible();
        await expect(page.getByText(t.catalog.noMatch, { exact: true })).toBeVisible();
        await page.getByTestId('catalog-filters').click();
        const barber = button(t.specialty.barber + ' (1)');
        await barber.click();
        await button(t.catalog.near).click();
        const search = page.getByRole('searchbox', { name: t.catalog.search });
        await expect(search).toHaveAccessibleDescription(t.catalog.locationFailed);
        await button(t.catalog.searchGo).click();
        await expect(search).toBeFocused();
        await searchFor(search, 'Łódź');
        await expect(page.getByRole('alert')).toHaveText(t.error.network);
        await target(button(t.retry));
        await button(t.retry).dblclick();
        await expect(page.getByText(t.catalog.noMatch, { exact: true })).toBeVisible();
        await expect(search).toHaveValue('Łódź');
        await expect(button(t.specialty.barber + ' ×')).toHaveAttribute('aria-pressed', 'true');
        expect(reads).toBe(2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of locale === 'pl' ? [320, 1280] : [320]) {
    test.describe(`saved salons in ${locale} at ${width}px`, () => {
      test.use({ locale });
      test('recent salon, nearby link, discounted time and double favorite actions', async ({
        page,
      }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        const person = { id: 'lx', email: 'lx@example.test', locale };
        await page.addInitScript((s) => {
          if (!localStorage.getItem('beauty.client.session'))
            localStorage.setItem('beauty.client.session', 'lx-client');
          if (localStorage.getItem('beauty.catalog.recent') === null)
            localStorage.setItem('beauty.catalog.recent', JSON.stringify([s]));
        }, salon);
        await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
        let expireOnBooking = false;
        await page.route('**/v1/client/me/contact', (r) => {
          if (expireOnBooking && r.request().headers().authorization === 'Bearer lx-client')
            return r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } });
          expect(r.request().headers().authorization).toBe(
            expireOnBooking ? 'Bearer lx-renewed' : 'Bearer lx-client',
          );
          return r.fulfill({ json: { email: person.email, name: null, phone: null } });
        });
        await page.route('**/v1/client/auth/code', (r) =>
          r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
        );
        await page.route('**/v1/client/auth/verify', (r) => {
          expect(r.request().postDataJSON()).toMatchObject({
            email: person.email,
            code: '123456',
            locale,
          });
          return r.fulfill({ json: { person, token: 'lx-renewed' } });
        });
        await page.route('**/v1/client/appointments?*', (r) => r.fulfill({ json: { items: [] } }));
        await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
        const mutations: string[] = [];
        let saved = false;
        await page.route('**/v1/client/favorites', (r) =>
          r.fulfill({ json: { items: saved ? [salon] : [] } }),
        );
        let release: () => void = () => {};
        let gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/v1/client/favorites/lx', async (r) => {
          mutations.push(r.request().method());
          await gate;
          saved = r.request().method() === 'PUT';
          await r.fulfill({ status: 204 });
        });
        const base = '**/v1/public/locations/lx';
        await page.route(base, (r) =>
          r.fulfill({
            json: {
              ...salon,
              todayHours: { date: '2026-12-05', intervals: [] },
              categories: [],
              photos: [],
              openingHours: [],
              services: [service],
              staff: [staff],
            },
          }),
        );
        await page.route(base + '/free-today', (r) => r.fulfill({ json: { staffIds: [] } }));
        await page.route(base + '/reviews*', (r) =>
          r.fulfill({ json: { enabled: false, items: [] } }),
        );
        await page.route('**/v1/public/locations?*', (r) => {
          const items =
            new URL(r.request().url()).searchParams.get('nearSalon') === salon.slug
              ? [{ ...salon, slug: 'neighbor', name: 'Studio Obok', distanceKm: 1.2 }]
              : [];
          return r.fulfill({ json: { ...empty, items, total: items.length } });
        });
        await page.route(base + '/availability?*', (r) => {
          const date = new URL(r.request().url()).searchParams.get('from');
          return r.fulfill({
            json: {
              slots: [
                {
                  date,
                  time: '10:00',
                  start: date + 'T09:00:00Z',
                  staffIds: ['ola'],
                  discountPercent: 20,
                },
              ],
            },
          });
        });
        await page.goto(app.url);
        const recent = page.getByRole('group', { name: t.catalog.recent });
        await scale(page, recent.getByRole('heading'), width);
        await recent.getByRole('button', { name: salon.name }).click();
        const neighbor = page.getByRole('link', { name: 'Studio Obok' });
        await target(neighbor);
        await expect(neighbor).toHaveAccessibleDescription(/1[,.]2/);
        const add = button(t.favorites.add);
        await target(add);
        await add.dblclick();
        await expect.poll(() => mutations.slice()).toEqual(['PUT']);
        release();
        await expect(button(t.favorites.remove)).toHaveText(t.favorites.saved);
        await button(t.salon.back).click();
        await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
        await page.getByRole('tab', { name: t.favorites.tab }).click();
        const card = page.getByRole('article', { name: salon.name });
        await card.getByRole('button', { name: t.catalog.more }).click();
        gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const remove = card.getByRole('button', { name: t.favorites.remove + ': ' + salon.name });
        await target(remove);
        await remove.dblclick();
        await expect.poll(() => mutations.slice()).toEqual(['PUT', 'DELETE']);
        release();
        await expect(page.getByText(t.favorites.empty)).toBeVisible();
        await page.getByRole('tab', { name: t.navigation.home, exact: true }).click();
        await recent.getByRole('button', { name: salon.name }).click();
        expireOnBooking = true;
        await button(t.salon.book).click();
        await page.getByRole('textbox', { name: t.signIn.email, exact: true }).fill(person.email);
        await button(t.signIn.sendCode).click();
        await page.getByLabel(t.signIn.code, { exact: true }).fill('123456');
        await button(t.signIn.confirm).click();
        await button(/^Cięcie LX,/).click();
        const slot = button(/^10:00.*90.*−20%$/);
        await target(slot);
        await expect(slot.getByText(/90/)).toHaveCSS('text-decoration-line', 'line-through');
        expect(mutations).toEqual(['PUT', 'DELETE']);
        await page.reload();
        await recent.getByRole('button', { name: t.catalog.clearLanguages }).click();
        await expect(recent).toHaveCount(0);
        await page.reload();
        await expect(button(homeWords(locale).search)).toBeVisible();
        await expect(recent).toHaveCount(0);
      });
    });
  }
}
