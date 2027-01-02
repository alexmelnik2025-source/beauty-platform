import { openClientTab } from './client-tabs';
import {
  recentMarketSalons,
  openSalonProductFromMarket,
  mockMarketSalon,
  salonStock,
} from './market-fixture';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { fill } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, locale: 'pl', isMobile: true, hasTouch: true });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

function reply(page: Page, url: string, json: unknown) {
  return page.route(url, (route) => route.fulfill({ json }));
}

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ey-test'));
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { name: null, phone: null } }),
  );
  await reply(page, '**/v1/client/me', { email: 'client@example.test', locale: 'pl' });
  await reply(page, '**/v1/client/waitlist', { items: [] });
  await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
  await reply(page, '**/v1/client/me/summary', {
    completed: 0,
    spent: [],
    salons: 0,
    firstVisitAt: null,
  });
}

async function doublePress(button: Locator) {
  await expect(button).toBeEnabled();
  await button.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

test('a stalled catalog search retries the same filters once', async ({ page }) => {
  const requests: string[] = [];
  await page.clock.install();
  await page.route('**/v1/public/shop/products?*', (r) => {
    requests.push(r.request().url());
    if (requests.length === 3) return;
    const url = new URL(r.request().url());
    const products = ['Serum', 'Maska']
      .filter((name) => name.toLowerCase().includes(url.searchParams.get('q') ?? ''))
      .map((name) => ({
        id: name,
        name,
        brand: null,
        photoId: null,
        ean: null,
        category: 'styling',
        fromPriceGrosze: 1000,
        offers: [
          {
            salon: { slug: 'ey', name: 'Studio EY', city: '', addressLine: '' },
            productId: name,
            priceGrosze: 1000,
            available: true,
            currency: 'PLN',
            fulfillment: ['pickup_at_salon'],
          },
        ],
      }));
    return r.fulfill({ json: { products, page: 1, pageSize: 24, total: products.length } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }));
  await page.getByRole('button', { name: pl.shop.categories.styling, exact: true }).click();
  const previous = page.getByRole('button', { name: /^Maska,/ });
  await expect(previous).toBeVisible();
  await expect.poll(() => requests.length).toBe(2);
  const field = page.getByLabel(pl.shop.search, { exact: true });
  await field.fill('serum');
  await page.clock.runFor(300);
  await expect.poll(() => requests.length).toBe(3);
  await page.clock.fastForward(30_001);
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  const retry = page.getByRole('button', { name: pl.retry, exact: true });
  await expectFits(retry);
  await doublePress(retry);
  await expectFits(page.getByRole('button', { name: /^Serum,/ }));
  await expect(field).toHaveValue('serum');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(requests).toHaveLength(4);
  expect(requests[3]).toBe(requests[2]);
  await expect(
    page.getByRole('button', { name: pl.shop.categories.styling, exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(previous).toHaveCount(0);
});

test('a late visit list cannot replace pickup at the existing visit after retry', async ({
  page,
}) => {
  const salon = { slug: 'ey', name: 'Studio EY' };
  const upcoming = '**/v1/client/appointments?scope=upcoming';
  await signIn(page);
  await recentMarketSalons(page, salon);
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await reply(
    page,
    '**/v1/public/locations/ey/products',
    salonStock([{ id: 'oil', name: 'Olejek', available: true, priceGrosze: 3000 }]),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await expect(page.getByRole('button', { name: /^Olejek,/ })).toBeVisible();
  // The Market card asks for the visits too: only the reads of the salon's page are held below.
  await page.route(upcoming, (r) => r.fulfill({ json: { items: [] } }));
  await page.clock.install();
  const cardRead = page.waitForResponse(upcoming);
  await page.getByRole('button', { name: /^Olejek,/ }).click();
  await cardRead;
  const reads: Route[] = [];
  await page.route(upcoming, (route) => {
    reads.push(route);
  });
  await mockMarketSalon(page, salon);
  await openSalonProductFromMarket(page, salon.name, /^Olejek,/);
  await expect.poll(() => reads.length).toBe(1);
  await page.clock.fastForward(30_001);
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  await expect(page.getByRole('button', { name: pl.shop.bookAndPickUp, exact: false })).toHaveCount(
    0,
  );
  await doublePress(page.getByRole('button', { name: pl.retry, exact: true }));
  await expect.poll(() => reads.length).toBe(2);
  await reads[1]!.fulfill({
    json: {
      items: [
        {
          id: 'visit',
          status: 'confirmed',
          salon,
          start: new Date(Date.now() + 86400000).toISOString(),
          timezone: 'Europe/Warsaw',
        },
      ],
    },
  });
  const reserve = page.getByRole('button', { name: /^Odbiorę przy wizycie/ });
  await expect(reserve).toBeEnabled();
  await reads[0]!.fulfill({ json: { items: [] } });
  await expect(reserve).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('moving products keeps every reserved piece through booking confirmation', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-30T10:00:00Z'));
  const salon = { slug: 'studio-ey', name: 'Studio EY', city: 'Warszawa', addressLine: 'Prosta 1' };
  const service = { id: 'cut', name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 };
  const staff = { id: 'ola', displayName: 'Ola' };
  const location = '**/v1/public/locations/' + salon.slug;
  const visit = {
    id: 'old',
    status: 'cancelled',
    salon,
    service,
    staff,
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    date: '2026-11-29',
    time: '11:00',
    start: '2026-11-29T10:00:00Z',
    coupons: [],
    bookAgain: { slug: salon.slug, serviceId: service.id, staffId: staff.id },
  };
  const base = '**/v1/client/appointments/old';
  const slot = {
    date: '2026-12-01',
    time: '11:00',
    start: '2026-12-01T10:00:00Z',
    staffIds: [staff.id],
  };
  await signIn(page);
  await reply(page, '**/v1/client/appointments?scope=past', { items: [visit] });
  await reply(page, base, visit);
  await reply(page, base + '/photos', { items: [], deleteAfter: null });
  const reads: Route[] = [];
  await page.route(base + '/products', (route) => {
    reads.push(route);
  });
  await reply(page, location, {
    ...salon,
    timezone: visit.timezone,
    currency: visit.currency,
    categories: [],
    services: [{ ...service, priceFromGrosze: 8000, priceToGrosze: 8000 }],
    staff: [{ ...staff, prices: [], serviceIds: [service.id], languages: [], specialties: [] }],
  });
  await reply(page, location + '/availability?*', { slots: [slot] });
  await reply(page, location + '/holds', {
    ...slot,
    holdId: 'held',
    holdToken: 'test-hold',
    expiresAt: '2026-11-30T10:10:00Z',
    priceGrosze: service.priceGrosze,
    currency: visit.currency,
  });
  await reply(page, '**/v1/client/holds/held/confirm', {
    manageToken: 'new-visit',
    appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
  });
  const pickups: unknown[] = [];
  await page.route('**/v1/public/appointments/new-visit/products', (route) => {
    pickups.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await enlargeText(page.getByRole('heading', { name: pl.visits.title, exact: true }));
  await page.getByRole('tab', { name: 'Minione' }).click();
  await page.getByRole('button', { name: /Strzyżenie, Studio EY/ }).click();
  await expect.poll(() => reads.length).toBe(1);
  await reads[0]!.abort('internetdisconnected');
  const error = page.getByRole('tabpanel', { name: pl.appTitle }).getByRole('alert');
  await expect(error).toBeVisible();
  await expect(error).toHaveText(pl.error.network);
  await expect(page.getByRole('button', { name: pl.visit.bookAgain })).toHaveCount(0);
  await doublePress(page.getByRole('button', { name: pl.retry, exact: true }));
  await expect.poll(() => reads.length).toBe(2);
  const row = {
    id: 'first',
    productId: 'oil',
    name: 'Olejek do pielęgnacji włosów',
    quantity: 2,
    status: 'reserved',
    totalGrosze: 6000,
  };
  await reads[1]!.fulfill({
    json: {
      currency: 'PLN',
      reservations: [
        row,
        { ...row, id: 'second', quantity: 1, totalGrosze: 3000 },
        { ...row, productId: null, id: 'deleted' },
        { ...row, status: 'handed', id: 'collected' },
      ],
    },
  });
  const card = page.getByRole('region', { name: pl.visitProducts.moveTitle });
  await expectFits(card.getByText(row.name + ' × 2', { exact: true }));
  await expectFits(card.getByText(row.name, { exact: true }));
  await doublePress(card.getByRole('button', { name: pl.visitProducts.moveBook }));
  await page.getByRole('button', { name: slot.time, exact: true }).click();
  await page.getByRole('textbox', { name: pl.book.name, exact: true }).fill('Anna Nowak');
  await page.getByRole('textbox', { name: pl.book.phone, exact: true }).fill('600100200');
  await expect(page.getByRole('checkbox', { name: pl.book.acceptTerms })).toHaveCount(0);
  await page.getByRole('button', { name: pl.book.next, exact: true }).click();
  await doublePress(page.getByRole('button', { name: pl.book.reserve, exact: true }));
  await expect(page.getByRole('status')).toContainText(fill(pl.visitProducts.brought, { n: '3' }));
  expect(pickups).toEqual(Array(3).fill({ productId: 'oil', quantity: 1 }));
});
