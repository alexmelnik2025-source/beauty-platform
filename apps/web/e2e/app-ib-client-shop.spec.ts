import { openClientTab, putAside } from './client-tabs';
import {
  recentMarketSalons,
  openSalonProductFromMarket,
  mockMarketSalon,
  salonStock,
  publishSalonStock,
} from './market-fixture';
import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = { name: 'Salon IB', slug: 'salon-ib', city: 'Warszawa', addressLine: 'Prosta 1' };
const catalog = '**/v1/public/locations/' + salon.slug + '/products';
const serum = {
  id: 'serum',
  name: 'Serum regenerujące',
  priceGrosze: 1299,
  brand: null,
  photoId: null,
};
const visitUrl = '**/v1/client/appointments/visit';
const labels = pl.visitProducts;

async function signedIn(page: Page, status: 'confirmed' | 'completed') {
  const date = status === 'confirmed' ? '2099-12-03' : '2026-01-03';
  const scope = status === 'confirmed' ? 'upcoming' : 'past';
  const visit = {
    id: 'visit',
    status,
    start: date + 'T09:00:00Z',
    date,
    time: '10:00',
    timezone: 'Europe/Warsaw',
    salon,
    currency: 'PLN',
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 5000, durationMinutes: 30 },
    staff: { id: 'ola', displayName: 'Ola' },
    coupons: [],
    discountGrosze: 0,
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ib-client'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'ib@example.test', locale: 'pl' } }),
  );
  await page.route('**/v1/client/me/summary', (r) =>
    r.fulfill({ json: { completed: 0, spent: [], salons: 0, firstVisitAt: null } }),
  );
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) =>
    r.fulfill({ json: { items: r.request().url().endsWith(scope) ? [visit] : [] } }),
  );
  await page.route(visitUrl, (r) => r.fulfill({ json: visit }));
  await page.route(visitUrl + '/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(visitUrl + '/review', (r) =>
    r.fulfill({ json: { canReview: false, review: null } }),
  );
}

test('an offline catalog retries to empty and distinguishes a sold-out item from an available free item', async ({
  page,
}) => {
  await recentMarketSalons(page, salon);
  const products = [
    { ...serum, id: 'missing', name: 'Maska', priceGrosze: 9900, available: false },
    { ...serum, priceGrosze: 0, available: true },
  ];
  let reads = 0;
  await page.route(catalog, (r) => {
    reads++;
    if (reads === 1) return r.abort('internetdisconnected');
    const items = reads === 2 ? [] : products;
    return r.fulfill({ json: salonStock(items) });
  });
  await page.goto(app.url);
  const entry = page.getByRole('tab', { name: pl.navigation.market, exact: true });
  await entry.click();
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  await page.getByRole('button', { name: pl.retry }).click();
  await expect(page.getByRole('status')).toHaveText(pl.shop.empty);
  await openClientTab(page, 'home');
  await entry.click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }));
  await expectFits(page.getByRole('button', { name: /Serum regenerujące, 0\s*zł/ }));
  const missing = page.getByRole('button', { name: /^Maska, .*Chwilowo brak$/, exact: true });
  await expectFits(missing);
  await expect(missing).toContainText(/99\s*zł/);
  await missing.click();
  await expect(page.getByRole('status')).toHaveText(pl.shop.soldOut);
  await expect(page.getByRole('button', { name: 'Odbiór w punkcie' })).toHaveCount(0);
});

test('reserving the last piece updates the catalog until cancellation on the visit', async ({
  page,
}) => {
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  await signedIn(page, 'confirmed');
  await publishSalonStock(page, salon);
  let reserved = false;
  const writes: string[] = [];
  const visitProducts = () => ({
    currency: 'PLN',
    canChange: true,
    available: [{ ...serum, available: !reserved }],
    reservations: reserved
      ? [
          {
            id: 'pickup',
            productId: serum.id,
            name: serum.name,
            status: 'reserved',
            quantity: 1,
            unitPriceGrosze: serum.priceGrosze,
            totalGrosze: serum.priceGrosze,
          },
        ]
      : [],
    totalGrosze: reserved ? serum.priceGrosze : 0,
  });
  await page.route(catalog, (r) =>
    r.fulfill({ json: salonStock([{ ...serum, available: !reserved }]) }),
  );
  await page.route(visitUrl + '/products', (r) => {
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON()).toEqual({ productId: serum.id, quantity: 1 });
      writes.push('reserve');
      expect(reserved).toBe(false);
      reserved = true;
    }
    return r.fulfill({ json: visitProducts() });
  });
  await page.route(visitUrl + '/products/pickup', (r) => {
    expect(r.request().method()).toBe('DELETE');
    writes.push('cancel');
    reserved = false;
    return r.fulfill({ json: visitProducts() });
  });
  await page.goto(app.url);
  const entry = page.getByRole('tab', { name: pl.navigation.market, exact: true });
  await entry.click();
  await enlargeText(page.getByRole('heading', { name: 'Market', exact: true }));
  const row = page.getByRole('button', { name: /^Serum regenerujące,/ });
  await expectFits(row.getByText(/^12,99\s*zł$/));
  await row.click();
  await mockMarketSalon(page, salon);
  await openSalonProductFromMarket(page, salon.name, /^Serum regenerujące,/);
  const reserve = page.getByRole('button', {
    name: /^Odbiorę przy wizycie · .*Serum regenerujące: Salon IB$/,
  });
  await expectFits(reserve);
  await reserve.click();
  await expect(page.getByRole('alert')).toContainText('Odłożone na wizytę');
  await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
  await expect(row).toHaveAccessibleName(/12,99\s*zł, Chwilowo brak$/);
  await row.click();
  await expect(page.getByRole('status')).toHaveText(pl.shop.soldOut);
  await expect(reserve).toHaveCount(0);
  await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
  await page.getByRole('button', { name: pl.salon.back, exact: true }).first().click();
  await page.getByRole('button', { name: pl.shop.backToShop, exact: true }).click();
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: /Strzyżenie, Salon IB/ }).click();
  const card = page.getByRole('region', { name: labels.title, exact: true });
  await expect(card).toContainText(/Razem za produkty: 12,99\s*zł/);
  const cancel = card.getByRole('button', { name: labels.giveBack + ': ' + serum.name });
  await expectFits(cancel);
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await page.getByRole('button', { name: pl.visit.back }).click();
  await entry.click();
  await expect(row).not.toContainText(pl.shop.soldOut);
  await row.click();
  await openSalonProductFromMarket(page, salon.name, /^Serum regenerujące,/);
  await expect(reserve).toBeEnabled();
  expect(writes).toEqual(['reserve', 'cancel']);
});

test('used products distinguish a sellout from a lost pickup confirmation', async ({ page }) => {
  await signedIn(page, 'completed');
  const oil = { ...serum, id: 'oil', name: 'Olejek do włosów' };
  const usedSerum = { ...serum, available: true, reservedForNext: false };
  let ordered = false;
  let orders = 0;
  const usedList = () => ({
    products: [
      usedSerum,
      {
        ...oil,
        available: !ordered,
        reservedForNext: false,
        ...(ordered && { pickupStatus: 'reserved' }),
      },
    ],
    currency: 'PLN',
    rebook: { serviceId: 'cut', staffId: 'ola' },
    nextVisit: null,
  });
  await page.route(visitUrl + '/products', (r) =>
    r.fulfill({ json: { reservations: [], available: [], canChange: false } }),
  );
  await page.route(visitUrl + '/products/used', (r) => r.fulfill({ json: usedList() }));
  await page.route(visitUrl + '/products/pickup', (r) => {
    const { productId, quantity } = r.request().postDataJSON();
    expect(quantity).toBe(1);
    if (productId === serum.id) {
      usedSerum.available = false;
      return r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
    }
    expect(productId).toBe(oil.id);
    orders++;
    ordered = true;
    return r.abort('connectionreset');
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Minione' }).click();
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: /Strzyżenie, Salon IB/ }).click();
  const card = page.getByRole('region', { name: labels.usedTitle });
  await enlargeText(card.getByRole('heading', { name: 'Czym Cię stylizowaliśmy' }));
  const pickup = (name: string) =>
    card.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze: ' + name, exact: true });
  await putAside(card, serum.name).click();
  await expect(pickup(serum.name)).toBeEnabled();
  await pickup(serum.name).click();
  await expect(card.getByRole('status')).toHaveText(/12,99\s*zł · chwilowo niedostępny/);
  // Sold out: there is nothing left to put aside.
  await expect(putAside(card, serum.name)).toHaveCount(0);
  await expect(pickup(serum.name)).toHaveCount(0);
  await expect(
    card.getByRole('button', { name: labels.saveForNext + ': ' + serum.name }),
  ).toHaveCount(0);
  await putAside(card, oil.name).click();
  await expectFits(pickup(oil.name));
  await pickup(oil.name).click();
  await expect(card.getByText(labels.pickupOrdered, { exact: true })).toBeVisible();
  await expect(pickup(oil.name)).toHaveCount(0);
  expect(orders).toBe(1);
});
