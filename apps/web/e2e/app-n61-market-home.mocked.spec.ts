import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { buyAgainWords } from '../../mobile-client/src/screens/buyAgainWords';
import { marketHomeWords } from '../../mobile-client/src/screens/marketHomeWords';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import type { MarketBasket } from '../../mobile-client/src/api';
import { enlargeText } from './app-audit-client-fixture';
import { mockClientMarket, mockMarketCountries } from './market-fixture';
import { serveApp } from './mobile-app';

const w = marketHomeWords.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true });

const item = (n: number, name: string, price: number, more = {}) => ({
  productId: 'offer-' + n,
  marketOfferId: 'market-' + n,
  catalogProductId: 'card-' + n,
  name,
  brand: 'Gestalt',
  variantLabel: '100 ml',
  photoId: null,
  priceGrosze: price,
  currency: 'PLN',
  salon: { slug: 'studio', name: 'Studio L', city: 'Warszawa' },
  ...more,
});
const start = new Date(Date.now() + 2 * 86400000).toISOString();
const visit = {
  appointmentId: 'visit-1',
  startAt: start,
  timezone: 'Europe/Warsaw',
  items: [item(1, 'Pasta matowa', 4200), item(2, 'Szampon', 3800)],
};
const mine = {
  nextVisit: visit,
  masterPicks: {
    ...visit,
    appointmentId: 'visit-0',
    startAt: '2026-12-20T12:00:00.000Z',
    recommendationId: 'rec-1',
    staff: 'Nazar',
    items: [item(3, 'Sea Salt Spray', 5900), item(4, 'Olejek do brody', 5400)],
  },
  buyAgain: [item(5, 'Balsam', 4900), item(6, 'Proszek', 4400), item(7, 'Krem', 3900)],
  nearby: [{ ...item(8, 'Grzebień', 2900), distanceKm: 1.2 }],
};
const catalogue = Array.from({ length: 8 }, (_, i) => ({
  id: 'card-' + (i + 1),
  name: 'Produkt ' + (i + 1),
  brand: 'Gestalt',
  category: i % 2 ? 'styling' : 'beard',
  ean: null,
  description: null,
  photoId: null,
  fromPriceGrosze: 4000,
  offers: [
    {
      productId: 'offer-' + (i + 1),
      marketOfferId: 'market-' + (i + 1),
      priceGrosze: 4000,
      currency: 'PLN',
      available: true,
      fulfillment: ['pickup_at_salon'],
      salon: { slug: 'studio', name: 'Studio L', city: 'Warszawa', addressLine: 'Prosta 1' },
    },
  ],
}));

/** The client's basket on the server: what is put into it stays. */
async function mockBasket(page: Page) {
  const inside = new Map<string, number>();
  let revision = 0;
  await page.route('**/v1/client/market/basket**', (r) => {
    const id = new URL(r.request().url()).pathname.split('/')[6];
    if (r.request().method() !== 'GET' && id) {
      const { quantity } = r.request().postDataJSON() as { quantity: number };
      if (quantity) inside.set(id, quantity);
      else inside.delete(id);
      revision++;
    }
    const items = mine.masterPicks.items
      .filter((p) => inside.has(p.marketOfferId))
      .map((p) => ({
        marketOfferId: p.marketOfferId,
        catalogProductId: p.catalogProductId,
        name: p.name,
        variantLabel: p.variantLabel,
        brand: p.brand,
        photoId: null,
        seller: 'Studio L',
        quantity: 1,
        priceGrosze: p.priceGrosze,
        previousPriceGrosze: null,
        totalGrosze: p.priceGrosze,
      }));
    const totalGrosze = items.reduce((sum, p) => sum + p.totalGrosze, 0);
    const pickup = { at: null, timezone: 'Europe/Warsaw', lapsed: false };
    const salon = { ...visit.items[0]!.salon, addressLine: 'Prosta 1' };
    return r.fulfill({
      json: {
        revision,
        country: 'PL',
        currency: 'PLN',
        parts: items.length ? [{ salon, pickup, items, subtotalGrosze: totalGrosze }] : [],
        unavailable: [],
        totalGrosze,
        calculation: null,
      } as unknown as MarketBasket,
    });
  });
}

async function open(page: Page, signedIn: boolean, home: object | null) {
  const asked: URLSearchParams[] = [];
  const reserved: unknown[] = [];
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  if (signedIn) {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n61-test'));
    await mockClientMarket(page, 'n61-test');
    await mockBasket(page);
    await page.route('**/v1/client/me', (r) =>
      r.fulfill({ json: { id: 'client', email: 'client@example.test', locale: 'pl' } }),
    );
    for (const path of ['favorites', 'appointments?*', 'waitlist'])
      await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
    await page.route('**/v1/client/market/favorites', (r) => r.fulfill({ json: { ids: [] } }));
    await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
    await page.route('**/v1/client/appointments/visit-1/products', (r) => {
      reserved.push(r.request().postDataJSON());
      return r.fulfill({
        json: { reservations: [{ productId: 'offer-1', quantity: 1, status: 'reserved' }] },
      });
    });
  } else await mockMarketCountries(page);
  await page.route('**/v1/public/shop/products?*', (r) =>
    r.fulfill({ json: { products: catalogue, total: 8, page: 1, pageSize: 24 } }),
  );
  await page.route('**/v1/public/shop/products/card-3*', (r) => r.fulfill({ json: catalogue[2] }));
  await page.route('**/v1/public/shop/home?*', (r) => {
    asked.push(new URL(r.request().url()).searchParams);
    return home ? r.fulfill({ json: home }) : r.fulfill({ status: 503, json: {} });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  return { asked, reserved };
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, ...(typeof name === 'string' && { exact: true }) });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('a regular client sees the visit, the advice and what was bought', async ({ page }, info) => {
  const { reserved } = await open(page, true, mine);
  const advice = heading(page, fill(w.picks, { staff: 'Nazar' }));
  await expect(advice).toBeVisible();
  await expect(page.getByText(w.earns)).toBeVisible();
  await expect(heading(page, buyAgainWords.pl.again)).toBeVisible();
  // Four blocks are the limit, and the whole catalogue is one tap away.
  await expect(heading(page, w.near)).toHaveCount(0);
  await expect(heading(page, pl.shop.categoriesLabel)).toBeVisible();
  await expect(page.getByText('Produkt 1')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('regular.png') });

  await button(page, w.add + ': Sea Salt Spray').click();
  await expect(button(page, 'Koszyk, 1')).toBeVisible();
  await expect(button(page, marketWords.pl.added + ': Sea Salt Spray')).toBeVisible();
  await button(page, marketWords.pl.added + ': Sea Salt Spray').click();
  await expect(button(page, 'Koszyk, 1')).toHaveCount(0);

  await button(page, new RegExp('^' + w.pickup)).click();
  await expect(heading(page, w.pickup)).toBeVisible();
  await page.screenshot({ path: info.outputPath('visit.png') });
  await button(page, /Pasta matowa, Studio L$/).click();
  await expect(page.getByText(/^Odłożone na wizytę/)).toBeVisible();
  expect(reserved).toEqual([expect.objectContaining({ productId: 'offer-1', quantity: 1 })]);
  await button(page, pl.shop.backToShop).click();

  await button(page, /^Gestalt · Sea Salt Spray,/).click();
  await expect(heading(page, 'Produkt 3')).toBeVisible();
  await button(page, pl.shop.backToShop).click();
  await expect(advice).toBeVisible();
  await button(page, pl.shop.all + ' ›').click();
  await expect(page.getByText('Produkt 1').first()).toBeVisible();

  await button(page, pl.shop.backToShop).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await enlargeText(advice);
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: info.outputPath('regular-320.png') });
});

test('a guest starts with the categories and sees what is near after a tap', async ({
  page,
  context,
}, info) => {
  const { asked } = await open(page, false, { nearby: mine.nearby });
  await expect(button(page, pl.shop.categories.beard)).toBeVisible();
  // Nobody knows the place: the whole catalogue is there and the phone asks nothing by itself.
  await expect(page.getByText('Produkt 1').first()).toBeVisible();
  await expect(heading(page, marketWords.pl.products)).toBeVisible();
  expect(asked).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('guest.png') });

  await context.setGeolocation({ latitude: 52.2, longitude: 21 });
  await context.grantPermissions(['geolocation']);
  await button(page, w.nearShow).click();
  await expect(heading(page, w.near)).toBeVisible();
  await expect(page.getByText(/1,2 km/)).toBeVisible();
  expect(asked[0]!.get('near')).toBe('52.200,21.000');
  await expect(button(page, w.nearShow)).toHaveCount(0);
  await expect(page.getByText('Produkt 1').first()).toBeAttached();
  await page.screenshot({ path: info.outputPath('guest-near.png') });
});

test('without the blocks the home is the catalogue, as before', async ({ page }) => {
  await open(page, true, null);
  await expect(page.getByText('Produkt 1').first()).toBeVisible();
  await expect(heading(page, marketWords.pl.products)).toBeVisible();
});
