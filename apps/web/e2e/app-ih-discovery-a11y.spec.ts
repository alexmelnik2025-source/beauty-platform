import { placeWords } from '../../mobile-client/src/screens/home/placeWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { catalogFilters } from '../../mobile-client/src/locales/catalogFilters';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';
import { mockSalonNames, searchFor } from './salon-search';

const t = DICTIONARIES.pl;
const salon = {
  slug: 'ih-salon',
  name: 'Studio pielęgnacji włosów przy ulicy Długiej',
  latitude: 52.23,
  longitude: 21.01,
  city: 'Warszawa',
  addressLine: 'ul. Długa 12',
  postalCode: '00-001',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  bookable: true,
  languages: ['pl'],
  distanceKm: null,
  priceFromGrosze: 5400,
  rating: 4.5,
  reviewCount: 17,
  todayHours: [{ start: '00:00', end: '24:00' }],
};
const neighbor = {
  ...salon,
  name: 'Pracownia przy placu Zamkowym',
  slug: 'ih-nearby',
  distanceKm: 1.2,
};
const ratingLabel = 'Ocena: 4,5 z 5, Opinie: 17';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 800 }, locale: 'pl-PL', isMobile: true });

async function mockDirectory(page: Page) {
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
  await page.route('**/v1/public/locations?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const items = params.has('nearSalon') ? [neighbor] : [salon];
    return route.fulfill({
      json: {
        items,
        total: items.length,
        page: 1,
        pageCount: 1,
        openNowCount: 1,
        languageCounts: {},
        specialtyCounts: {},
      },
    });
  });
  const path = '**/v1/public/locations/' + salon.slug;
  await page.route(path, (route) =>
    route.fulfill({
      json: {
        ...salon,
        todayHours: { date: '2026-12-03', intervals: salon.todayHours },
        openingHours: [],
        photos: [],
        categories: [],
        staff: [],
        services: [],
      },
    }),
  );
  await page.route(path + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
  await page.route(path + '/reviews*', (route) =>
    route.fulfill({ json: { enabled: false, items: [] } }),
  );
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const mode of ['denied', 'unavailable'] as const) {
  test(`${mode} location offers keyboard access to a city search`, async ({ page }) => {
    await mockDirectory(page);
    await page.addInitScript((mode) => {
      Object.defineProperty(navigator, 'geolocation', {
        value:
          mode === 'unavailable'
            ? undefined
            : {
                getCurrentPosition(_success: unknown, fail: (reason: unknown) => void) {
                  fail({ code: 1 });
                },
              },
      });
    }, mode);
    await page.goto(app.url);
    await enlargeText(page.getByText(homeWords('pl').search));
    await button(page, homeWords('pl').search).click();
    await page.getByTestId('catalog-filters').click();
    const open = button(page, t.catalog.openNow + ' (1)');
    await open.click();
    await page.getByRole('button', { name: catalogFilters['pl'].showResults }).click();
    const article = page.getByRole('article', { name: salon.name });
    await expect(article).toBeVisible();
    const near = button(page, t.catalog.near);
    await page.getByTestId('catalog-filters').click();
    await near.press('Enter');
    const message = page.getByRole('alert');
    await expect(message).toHaveText(t.catalog.locationFailed);
    await expectFits(message);
    await expect(article).toHaveCount(0);
    await expect(page.getByTestId('catalog-filters')).toHaveAccessibleName(
      catalogFilters['pl'].filters + ' (1)',
    );
    const manual = button(page, t.catalog.searchGo);
    await page.getByTestId('catalog-filters').focus();
    // N24: "Lista · InVib · Mapa" stand between the filters and the message.
    for (const view of [t.catalog.viewList, 'InVib', t.catalog.viewMap]) {
      await page.keyboard.press('Tab');
      await expect(button(page, view)).toBeFocused();
    }
    await page.keyboard.press('Tab');
    await expect(manual).toBeFocused();
    await manual.press('Enter');
    const search = page.getByRole('searchbox', { name: t.catalog.search });
    await expect(search).toBeFocused();
    await expect(search).toHaveAccessibleDescription(t.catalog.locationFailed);
    const lookup = page.waitForRequest((request) => {
      const params = new URL(request.url()).searchParams;
      return params.get('q') === 'Warszawa' && !params.has('near');
    });
    await searchFor(search, 'Warszawa');
    await lookup;
    await expect(message).toHaveCount(0);
    await expectFits(article.getByRole('heading', { name: salon.name }));
    await expectFits(article.getByText(/^★ /));
    await expectFits(article.getByRole('status', { name: t.salon.openUntilMidnight }));
  });
}

test('a late permission denial leaves manual results and keyboard focus in place', async ({
  page,
}) => {
  await mockDirectory(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(_success: unknown, fail: (reason: unknown) => void) {
          window.addEventListener('ih-deny', () => fail({ code: 1 }), { once: true });
        },
      },
    });
  });
  await page.goto(app.url);
  await button(page, homeWords('pl').search).click();
  await page.getByTestId('catalog-filters').click();
  await button(page, t.catalog.near).click();
  await expect(button(page, t.catalog.locating)).toBeDisabled();
  await page.getByRole('button', { name: catalogFilters['pl'].showResults }).click();
  const search = page.getByRole('searchbox', { name: t.catalog.search });
  await searchFor(search, 'Warszawa');
  const result = page.getByRole('article', { name: salon.name });
  await expect(result).toBeVisible();
  const focused = () =>
    page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
  const before = await focused();
  await page.evaluate(() => window.dispatchEvent(new Event('ih-deny')));
  expect(await focused()).toBe(before);
  await expect(page.getByText(t.catalog.locationFailed)).toHaveCount(0);
  await expect(result).toBeVisible();
});

test('map selection focuses the card before its action and nearby links describe their salon', async ({
  page,
}) => {
  await mockDirectory(page);
  await page.goto(app.url);
  await enlargeText(page.getByText(homeWords('pl').search));
  await button(page, homeWords('pl').search).click();
  await button(page, t.catalog.viewMap).click();
  const marker = button(page, fill(t.catalog.marker, { name: salon.name }));
  await marker.press('Enter');
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  const card = page.getByRole('region', { name: salon.name, exact: true });
  const heading = card.getByRole('heading', { name: salon.name });
  await expect(heading).toBeFocused();
  await expectFits(heading);
  await expectFits(card.getByRole('img', { name: ratingLabel }));
  await page.keyboard.press('Tab');
  const book = card.getByRole('button', { name: t.salon.book + ': ' + salon.name });
  await expect(book).toBeFocused();
  await marker.press('Enter');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(book).toBeFocused();
  await book.press('Enter');
  const nearby = page.getByRole('link', { name: neighbor.name, exact: true });
  await expectFits(nearby);
  await expect(nearby).toHaveAccessibleDescription(/1,2 km stąd/);
  await expect(nearby).toHaveAccessibleDescription(/Otwarte · do północy/);
  await expect(nearby).toHaveAccessibleDescription(/4,5 z 5, Opinie: 17/);
});

test('recent salons and favorite actions follow reading order and the heart toggles by keyboard', async ({
  page,
}) => {
  await mockDirectory(page);
  await page.addInitScript(
    ({ salon, neighbor }) => {
      localStorage.setItem('beauty.client.session', 'ih-client');
      localStorage.setItem('beauty.catalog.recent', JSON.stringify([salon, neighbor]));
    },
    { salon, neighbor },
  );
  await page.route('**/v1/client/me', (route) =>
    route.fulfill({ json: { email: 'ih@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/appointments?*', (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route('**/v1/client/waitlist', (route) => route.fulfill({ json: { items: [] } }));
  let saved = false;
  await page.route('**/v1/client/favorites', (route) =>
    route.fulfill({ json: { items: saved ? [salon] : [] } }),
  );
  await page.route('**/v1/client/favorites/' + salon.slug, (route) => {
    saved = route.request().method() === 'PUT';
    return route.fulfill({ status: 204 });
  });
  await page.goto(app.url);
  const recent = page.getByRole('group', { name: t.catalog.recent });
  await enlargeText(recent.getByRole('heading'));
  const first = recent.getByRole('button', { name: salon.name });
  await expectFits(first);
  const clear = recent.getByRole('button', { name: t.catalog.clearLanguages });
  await clear.focus();
  await expect(clear).toBeFocused();
  await clear.press('Tab');
  await expect(first).toBeFocused();
  await first.press('Tab');
  await expect(recent.getByRole('button', { name: neighbor.name })).toBeFocused();
  await first.press('Enter');
  const add = button(page, t.favorites.add);
  await expectFits(add);
  await add.press('Enter');
  await expect(button(page, t.favorites.remove)).toHaveText(t.favorites.saved);
  await button(page, t.salon.back).click();
  await page.getByRole('tab', { name: t.visits.profile, exact: true }).click();
  await page.getByRole('tab', { name: t.favorites.tab }).click();
  const card = page.getByRole('article', { name: salon.name });
  await expectFits(card.getByRole('heading'));
  const book = card.getByRole('button', { name: t.salon.book + ': ' + salon.name });
  await book.press('Tab');
  const more = card.getByRole('button', { name: t.catalog.more });
  await expect(more).toBeFocused();
  await more.press('Enter');
  await page.keyboard.press('Tab');
  await expect(
    card.getByRole('button', { name: t.favorites.open + ': ' + salon.name }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  const remove = card.getByRole('button', { name: t.favorites.remove + ': ' + salon.name });
  await expect(remove).toBeFocused();
  await expectFits(remove);
  await remove.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: t.favorites.empty })).toBeVisible();
  expect(saved).toBe(false);
});

test('the window for choosing a place has a name', async ({ page }) => {
  await mockDirectory(page);
  await page.goto(app.url);
  const words = placeWords('pl');
  await page.getByRole('button', { name: new RegExp('^' + words.location) }).click();
  await expect(page.getByRole('dialog', { name: words.search })).toBeVisible();
});
