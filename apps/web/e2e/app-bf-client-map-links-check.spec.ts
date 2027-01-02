import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import { openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const studio = {
  slug: 'bf',
  name: 'Studio Magnolia',
  latitude: 52.23,
  longitude: 21.01,
  addressLine: 'Prosta 12',
  city: 'Warszawa',
  postalCode: '00-001',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  todayHours: [],
  rating: null,
  priceFromGrosze: null,
  distanceKm: null,
  bookable: true,
};
const missing = {
  ...studio,
  slug: 'missing',
  name: 'Studio Iris',
  latitude: null,
  longitude: null,
};
const adjacent = Array.from({ length: 24 }, (_, i) => ({
  ...studio,
  slug: 'bf-' + i,
  name: studio.name + ' ' + i,
}));

async function target(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).toHaveAccessibleName(/\S/);
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
}

for (const locale of auditLocales)
  for (const width of [320, 390]) {
    test.describe('BF ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      const t = DICTIONARIES[locale];
      test('denied location, offline pins and a new area without coordinates at 130%', async ({
        page,
      }) => {
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'geolocation', {
            value: {
              getCurrentPosition(_: unknown, fail: (reason: unknown) => void) {
                fail({ code: 1 });
              },
            },
          }),
        );
        await page.route('**/v1/**', (r) => r.fulfill({ json: { staffIds: [] } }));
        await page.route('**/v1/public/locations?**', (r) => {
          const items =
            new URL(r.request().url()).searchParams.get('q') === 'Iris'
              ? [missing]
              : [...adjacent, missing];
          return r.fulfill({
            json: {
              items,
              total: items.length,
              page: 1,
              pageCount: 1,
              openNowCount: 0,
              languageCounts: {},
              specialtyCounts: {},
            },
          });
        });
        await page.route('https://tile.openstreetmap.org/**', (r) =>
          new URL(r.request().url()).pathname.startsWith('/6/')
            ? r.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
              })
            : r.abort('internetdisconnected'),
        );
        await mockSalonNames(page);
        await page.goto(app.url);
        await enlargeText(page.getByText(homeWords(locale).search, { exact: true }), width);
        await button(homeWords(locale).search).click();
        await page.getByTestId('catalog-filters').click();
        await button(t.catalog.near).click();
        await expect(page.getByText(t.catalog.locationFailed, { exact: true })).toBeVisible();
        await button(t.catalog.viewMap).click();
        const map = page.getByRole('region', { name: t.catalog.mapTitle });
        await expect(map.getByRole('alert')).toHaveText(t.catalog.mapOffline);
        await target(button(t.retry));
        const pins = map.getByRole('button');
        await expect(pins).toHaveCount(adjacent.length);
        expect(
          await pins.evaluateAll((nodes) =>
            nodes.every((el) => {
              const b = el.getBoundingClientRect();
              return b.width >= 44 && b.height >= 44 && b.left >= 0 && b.right <= innerWidth;
            }),
          ),
        ).toBe(true);
        const name = adjacent[12]!.name;
        await button(fill(t.catalog.marker, { name })).click();
        const card = page.getByRole('region', { name, exact: true });
        await expect(card.getByRole('heading', { name })).toBeFocused();
        await target(card.getByRole('button', { name: t.salon.book + ': ' + name }));
        await searchFor(page.getByRole('searchbox', { name: t.catalog.search }), 'Iris');
        await expect(map.getByRole('status')).toHaveText(t.catalog.mapEmpty);
        await expect(pins).toHaveCount(0);
        await expect(card).toHaveCount(0);
        await expect(map.getByRole('alert')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }

test('reopen a stale salon link, cancel a double tap and recover from a share error', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const url = app.url + '/pl/b/bf';
  let stale = true;
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await page.route('**/v1/public/locations/bf', (r) =>
    stale
      ? r.fallback()
      : r.fulfill({
          json: {
            ...studio,
            todayHours: { date: '2026-12-04', intervals: [] },
            photos: [],
            openingHours: [],
            categories: [],
            staff: [],
            services: [],
          },
        }),
  );
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto(url);
  await expect(page.getByRole('alert')).toHaveText(t.error.notFound);
  stale = false;
  await page.goto(url);
  const share = page.getByRole('button', { name: t.salon.shareSalon, exact: true });
  await target(share);
  const copies: string[] = [];
  await page.exposeFunction('recordCopy', (value: string) => copies.push(value));
  const attempts = await share.evaluate((el) => {
    let count = 0;
    const record = (
      window as Window & typeof globalThis & { recordCopy: (value: string) => Promise<void> }
    ).recordCopy;
    Object.defineProperties(navigator, {
      share: {
        value: async () => {
          count++;
          throw new DOMException('Closed', 'AbortError');
        },
        configurable: true,
      },
      clipboard: { value: { writeText: record } },
    });
    (el as HTMLElement).click();
    (el as HTMLElement).click();
    Object.defineProperty(navigator, 'share', {
      value: async () => {
        throw new Error('Unavailable');
      },
    });
    return count;
  });
  expect(attempts).toBe(1);
  expect(copies).toEqual([]);
  await expect(page.getByText(t.salon.copied, { exact: true })).toHaveCount(0);
  await share.click();
  await expect(page.getByText(t.salon.copied, { exact: true })).toBeVisible();
  expect(copies).toEqual([expect.stringMatching(/\/pl\/b\/bf$/)]);
});

test('unsupported private routes do not open a salon, sign-in returns to visits', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const email = 'bf@example.test';
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.route('**/v1/client/auth/verify', (r) =>
    r.fulfill({
      json: {
        person: { id: 'bf', email, locale: 'pl' },
        token: 'bf-test',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      },
    }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 0, salons: 0, spent: [], firstVisitAt: null } }),
  );
  for (const path of ['/pl/voucher/expired', '/pl/visit/expired']) {
    await page.goto(app.url + path);
    await expect(
      page.getByRole('button', { name: homeWords('pl').search, exact: true }),
    ).toBeVisible();
  }
  await openVisitsSignIn(page);
  await page.getByRole('textbox', { name: t.signIn.email }).fill(email);
  await page.getByRole('button', { name: t.signIn.sendCode }).click();
  await page.getByRole('textbox', { name: t.signIn.code }).fill('123457');
  await page.getByRole('button', { name: t.signIn.confirm, exact: true }).click();
  await expect(page.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
});
