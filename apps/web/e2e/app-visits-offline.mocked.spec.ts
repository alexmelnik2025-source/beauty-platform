import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { offlineWords } from '../../mobile-client/src/screens/offlineWords';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { nearestVisitWords } from '../../mobile-client/src/screens/home/nearestVisitWords';
import { auditLocales } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

/**
 * The client's upcoming visits without internet, and the nearest one on the start screen
 * (owner's "yes" of 02.01.2027). "Without internet" here is a request that gets no answer.
 */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const NOW = new Date('2027-01-02T07:40:00Z');
const COPY = 'beauty.visits.copy';
const person = { id: 'client', email: 'anna@example.com', locale: 'pl' };

function visit(id: string, date: string, more: object = {}) {
  return {
    id,
    status: 'confirmed',
    start: `${date}T09:00:00Z`,
    end: `${date}T10:00:00Z`,
    date,
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    discountGrosze: 0,
    awaitingApproval: false,
    changeableUntil: `${date}T07:45:00Z`,
    canChange: true,
    service: { id: 's', name: 'Strzyżenie krótkie', durationMinutes: 60, priceGrosze: 14000 },
    staff: { id: 'm', displayName: 'Nazar' },
    salon: {
      name: 'GESTALT BARBERSHOP',
      slug: 'gestalt',
      addressLine: 'ul. Łopuszańska 57/U1',
      city: 'Warszawa',
      postalCode: '02-232',
      state: null,
      phone: '+48453354786',
    },
    wishes: { mood: null, drink: null, note: 'bez rozmowy' },
    wishQuestions: { mood: false, drinks: [], note: true },
    canChangeWishes: true,
    bookAgain: null,
    coupons: [],
    canRate: false,
    ...more,
  };
}

/** The server with these visits; `net.on = false` cuts the phone off, `net.status` refuses. */
async function phone(page: Page, visits: object[], locale = 'pl', past: object[] = []) {
  const net = { on: true, status: 0, visits, upcoming: 0 };
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('beauty.client.session', 'token');
    sessionStorage.setItem('seeded', '1');
  });
  await page.route('**/v1/**', (route) => {
    if (!net.on) return route.abort('internetdisconnected');
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (net.status && path.startsWith('/v1/client/'))
      return route.fulfill({ status: net.status, json: { error: { message: 'no' } } });
    if (path === '/v1/client/me') return route.fulfill({ json: { ...person, locale } });
    if (path === '/v1/client/auth/logout') return route.fulfill({ status: 204 });
    if (path === '/v1/client/appointments') {
      const upcoming = url.searchParams.get('scope') === 'upcoming';
      if (upcoming) net.upcoming++;
      return route.fulfill({ json: { items: upcoming ? net.visits : past } });
    }
    const one = net.visits.find(
      (v) => path === `/v1/client/appointments/${(v as { id: string }).id}`,
    );
    if (one) return route.fulfill({ json: one });
    if (path.endsWith('/availability'))
      return route.fulfill({
        json: {
          slots: [
            ['2027-01-05', '10:00'],
            ['2027-01-06', '14:30'],
            ['2027-01-08', '17:00'],
          ].map(([date, time]) => ({
            start: `${date}T${time}:00+01:00`,
            date,
            time,
            staffIds: ['m'],
          })),
        },
      });
    if (path.endsWith('/products'))
      return route.fulfill({
        json: {
          currency: 'PLN',
          canChange: true,
          reservations: [],
          available: [],
          totalGrosze: 3995,
        },
      });
    return route.fulfill({
      json: { items: [], openNowCount: 0, available: [], applied: [], tier: null, photos: [] },
    });
  });
  return net;
}

const copy = (page: Page) => page.evaluate((key) => localStorage.getItem(key), COPY);
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).first();

for (const locale of auditLocales)
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true });
    test('started without internet: the tabs, the visit with its way and phone, then fresh again', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const words = offlineWords[locale];
      const net = await phone(page, [visit('a', '2027-01-05'), visit('b', '2027-01-09')], locale);
      await page.goto(app.url);
      const card = page.getByTestId('home-visit');
      await expect(card).toContainText(nearestVisitWords[locale]);
      await expect(card.getByRole('button')).toHaveCount(1);
      await expect.poll(() => copy(page)).toContain('Nazar');
      expect(await copy(page)).not.toContain('bez rozmowy');

      net.on = false;
      await page.reload();
      // The bottom bar, the nearest visit and since when the data is.
      await expect(tab(page, t.appTitle)).toBeVisible();
      await expect(card).toBeVisible();
      const banner = page.getByTestId('offline').filter({ visible: true });
      await expect(banner).toContainText(words.title);
      await expect(banner).toContainText('08:40');
      await tab(page, t.appTitle).click();
      await expect(banner).toBeVisible();
      await expect(page.getByRole('alert').filter({ visible: true })).toHaveCount(0);

      await page
        .getByRole('button', { name: /^10:00 Strzyżenie krótkie/ })
        .first()
        .click();
      await expect(banner).toBeVisible();
      await expect(page.getByText(words.change)).toBeVisible();
      await expect(page.getByRole('button', { name: t.visit.move })).toBeDisabled();
      await expect(page.getByRole('button', { name: t.visit.cancel })).toBeDisabled();
      const route = page.getByRole('button', { name: visitCardWords[locale].route, exact: true });
      await expect(route.filter({ visible: true })).toBeEnabled();
      await expect(
        page
          .getByRole('button', { name: new RegExp(`^${visitCardWords[locale].call}`) })
          .filter({ visible: true }),
      ).toBeEnabled();
      await expect(page.getByText(visitCardWords[locale].calendar)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

      net.on = true;
      await page.clock.runFor(6_000);
      await expect(banner).toHaveCount(0);
      await expect(page.getByRole('button', { name: t.visit.move })).toBeEnabled();
    });
  });

test.describe('pl', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

  test('the connection is lost while the app is open: the visit still opens', async ({ page }) => {
    const net = await phone(page, [visit('a', '2027-01-05')]);
    await page.goto(app.url);
    const card = page.getByTestId('home-visit');
    await card.getByRole('button').click();
    // Opened once: what it costs with the products put aside is known.
    await expect(page.getByTestId('visit-payment')).toContainText('179,95');
    await page.getByRole('button', { name: DICTIONARIES.pl.visit.back }).click();
    net.on = false;
    // The card takes a second tap only after a moment.
    await page.clock.runFor(1_000);
    await card.getByRole('button').click();
    await expect(page.getByTestId('offline').filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId('offline-payment')).toContainText('179,95');
  });

  test('the day of the visit: how long is left, the way and the phone; one request', async ({
    page,
  }) => {
    const net = await phone(page, [visit('a', '2027-01-02'), visit('b', '2027-01-09')]);
    await page.goto(app.url);
    const card = page.getByTestId('home-visit');
    await expect(card).toContainText('Dziś, za 1 godz. 20 min');
    await expect(card.getByRole('button', { name: 'Trasa' })).toBeVisible();
    await expect(card.getByRole('button', { name: /^Zadzwoń/ })).toBeVisible();
    expect(net.upcoming).toBe(1);
    await page.clock.runFor(20 * 60_000);
    await expect(card).toContainText('za 1 godz.');
    // Finished: the next one takes its place.
    await page.clock.runFor(2.5 * 3_600_000);
    await expect(card).toContainText('za 7 dni');
  });

  test('no card without a visit, and no heading over an empty place', async ({ page }) => {
    await phone(page, []);
    await page.goto(app.url);
    await expect(page.getByText(DICTIONARIES.pl.discovery.noRecommendations)).toBeVisible();
    await expect(page.getByTestId('home-visit')).toHaveCount(0);
    await expect(page.getByText(/Najlepiej oceniane/i)).toHaveCount(0);
  });

  test('without a visit but with a past one: the three nearest times to book it again', async ({
    page,
  }) => {
    const done = visit('done', '2026-12-05', {
      status: 'completed',
      bookAgain: { slug: 'gestalt', serviceId: 's', staffId: 'm' },
    });
    const net = await phone(page, [], 'pl', [done]);
    await page.goto(app.url);
    const card = page.getByTestId('rebook-times');
    await expect(card).toContainText('Zapisz ponownie');
    await expect(card).toContainText('Strzyżenie krótkie · Nazar');
    await expect(card.getByRole('button')).toHaveCount(3);
    const opened = page.waitForRequest((r) => r.url().endsWith('/v1/public/locations/gestalt'));
    await card.getByRole('button', { name: /^14:30/ }).click();
    await opened;
    expect(net.upcoming).toBe(1);
  });

  for (const status of [401, 403, 404])
    test(`an answer ${status} never shows the copy`, async ({ page }) => {
      const net = await phone(page, [visit('a', '2027-01-05')]);
      await page.goto(app.url);
      await expect.poll(() => copy(page)).toContain('Nazar');
      net.status = status;
      await page.reload();
      if (status === 401) await expect(tab(page, DICTIONARIES.pl.appTitle)).toBeVisible();
      else await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByTestId('home-visit')).toHaveCount(0);
      await expect(page.getByTestId('offline')).toHaveCount(0);
      if (status === 401) expect(await copy(page)).toBeNull();
    });

  test('signing out erases the copy', async ({ page }) => {
    const t = DICTIONARIES.pl;
    await phone(page, [visit('a', '2027-01-05')]);
    await page.goto(app.url);
    await expect.poll(() => copy(page)).toContain('Nazar');
    await tab(page, t.visits.profile).click();
    await page.getByRole('button', { name: t.visits.signOut }).click();
    await expect.poll(() => copy(page)).toBeNull();
    await expect(page.getByTestId('home-visit')).toHaveCount(0);
  });
});
