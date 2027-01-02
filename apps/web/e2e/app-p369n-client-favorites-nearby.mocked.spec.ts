import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { mapWords } from '../../mobile-client/src/mapWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const salon = {
  slug: 'jasna',
  name: 'Studio Jasna',
  city: 'Warszawa',
  addressLine: 'Jasna 2',
  postalCode: '00-001',
  latitude: 52.23,
  longitude: 21.01,
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  bookable: true,
  languages: ['pl'],
  specialties: [],
  rating: null,
  reviewCount: 0,
  distanceKm: null,
  priceFromGrosze: null,
  todayHours: [],
};
const neighbor = {
  ...salon,
  slug: 'lilia',
  name: 'Studio Lilia',
  addressLine: 'Krótka 7',
  latitude: 52.24,
};

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

test('without GPS, retry nearby from a map pin and save the neighbor from recent salons', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.addInitScript(() => {
    localStorage.setItem('beauty.client.session', 'p369n');
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(_ok: unknown, fail: (reason: unknown) => void) {
          fail({ code: 1 });
        },
      },
    });
  });
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  let lookups = 0;
  const writes: string[] = [];
  let saved = false;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const reply = (json: unknown) => route.fulfill({ json });
    if (pathname === '/v1/client/me')
      return reply({ id: 'anna', email: 'anna@example.test', locale: 'pl' });
    if (pathname === '/v1/client/favorites') return reply({ items: saved ? [neighbor] : [] });
    if (pathname.startsWith('/v1/client/favorites/')) {
      writes.push(request.method() + ' ' + pathname);
      if (writes.length === 1)
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
      await pending;
      saved = true;
      return route.fulfill({ status: 204 });
    }
    if (pathname === '/v1/public/locations') {
      const near = searchParams.get('nearSalon');
      if (near === salon.slug && ++lookups === 1) return route.abort('internetdisconnected');
      const cityResults = searchParams.get('q') === neighbor.name ? [neighbor] : [salon];
      const items =
        near === salon.slug ? [{ ...neighbor, distanceKm: 1.2 }] : near ? [] : cityResults;
      return reply({
        items,
        total: items.length,
        page: 1,
        pageCount: 1,
        openNowCount: 0,
        languageCounts: {},
        specialtyCounts: {},
      });
    }
    const detail = [salon, neighbor].find((s) => pathname === '/v1/public/locations/' + s.slug);
    if (detail)
      return reply({
        ...detail,
        todayHours: { date: '2027-01-02', intervals: [] },
        openingHours: [],
        photos: [],
        categories: [],
        staff: [],
        services: [],
      });
    if (pathname.endsWith('/free-today')) return reply({ staffIds: [] });
    if (pathname.endsWith('/reviews')) return reply({ enabled: false, items: [] });
    return reply({ items: [] });
  });

  await page.goto(app.url);
  await enlargeText(page.getByText(homeWords('pl').search));
  await button(homeWords('pl').search).click();
  await button(t.catalog.viewMap).click();
  await button(mapWords('pl').locate).click();
  await expectFits(page.getByRole('alert').filter({ hasText: t.catalog.locationFailed }));
  await expect(page.getByRole('img', { name: mapWords('pl').here })).toHaveCount(0);
  await button(fill(t.catalog.marker, { name: salon.name })).click();
  await button(t.salon.book + ': ' + salon.name).click();

  await expect(page.getByText(t.salon.nearbyTitle)).toBeVisible();
  await expectFits(page.getByText(t.error.network));
  await button(t.retry).click();
  const link = page.getByRole('link', { name: neighbor.name, exact: true });
  await expectFits(link);
  await expect(link).toHaveAccessibleDescription(/1,2 km/);
  expect(lookups).toBe(2);
  await expect(page.getByText(t.error.network)).toHaveCount(0);
  await link.click();
  await expect(page.getByRole('heading', { name: neighbor.name, exact: true })).toBeVisible();
  await button(t.favorites.add).click();
  await expectFits(page.getByText(t.error.generic));
  await expect(button(t.favorites.add)).toBeEnabled();
  const save = 'PUT /v1/client/favorites/' + neighbor.slug;
  expect(writes).toEqual([save]);

  await page.goto(app.url);
  const recent = page.getByRole('group', { name: t.catalog.recent });
  await enlargeText(recent.getByRole('heading'));
  const entries = recent.getByRole('button', { name: /^Studio / });
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toHaveAccessibleName(neighbor.name);
  await expect(entries.last()).toHaveAccessibleName(salon.name);
  await entries.first().click();
  const add = button(t.favorites.add);
  // Keep the retry in flight until both clicks have landed.
  try {
    await add.dblclick();
    await expect(add).toBeDisabled();
    await expect.poll(() => writes.length).toBe(2);
  } finally {
    release();
  }
  await expect(button(t.favorites.remove)).toHaveText(t.favorites.saved);
  await button(t.salon.back).click();
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.favorites.tab }).click();
  const favorite = page.getByRole('article', { name: neighbor.name });
  await expectFits(favorite.getByRole('heading'));
  await expect(page.getByRole('article', { name: salon.name })).toHaveCount(0);
  expect(writes).toEqual([save, save]);
});
