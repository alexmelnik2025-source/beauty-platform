import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { sellerWords } from '../../mobile-client/src/screens/sellerWords';
import { enlargeText } from './app-audit-client-fixture';
import { mockMarketCountries } from './market-fixture';
import { serveApp } from './mobile-app';

const w = marketWords.pl;
const s = sellerWords.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  viewport: { width: 390, height: 900 },
  isMobile: true,
  hasTouch: true,
  geolocation: { latitude: 52.2, longitude: 21 },
  permissions: ['geolocation'],
});

const offer = (slug: string, name: string, legalName: string, price: number, more = {}) => ({
  productId: 'offer-' + slug,
  variantLabel: '100 ml',
  priceGrosze: price,
  currency: 'PLN',
  available: true,
  fulfillment: ['pickup_at_salon'],
  shippingPriceGrosze: 1499,
  freeShippingFromGrosze: null,
  checkoutSeller: {
    legalName,
    registrationNumber: '0000000000',
    registrationCountry: 'PL',
    legalAddress: 'Prosta 1, Warszawa',
  },
  salon: { slug, name, city: 'Warszawa', addressLine: 'Prosta 1' },
  ...more,
});
const product = {
  id: 'card-1',
  name: 'Pasta matowa',
  brand: 'Gestalt',
  category: 'styling',
  ean: null,
  description: null,
  photoId: null,
  fromPriceGrosze: 3690,
  offers: [
    offer('praga', 'Barber Praga', 'Praga Sp. z o.o.', 3690, { fulfillment: ['shipping'] }),
    offer('studio', 'Studio L', 'Studio L Anna Nowak', 3995),
    offer('centrum', 'Salon Centrum', 'Centrum S.A.', 4100, {
      fulfillment: ['pickup_at_salon', 'shipping'],
    }),
    // Cheaper, but of another size: it has no place among the 100 ml ones.
    { ...offer('mini', 'Mini Salon', 'Mini', 900), variantLabel: '30 ml' },
  ],
};

async function open(page: Page) {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockMarketCountries(page);
  await page.route('**/v1/public/shop/products?*', (r) =>
    r.fulfill({ json: { products: [product], total: 1, page: 1, pageSize: 24 } }),
  );
  await page.route('**/v1/public/shop/products/card-1*', (r) => r.fulfill({ json: product }));
  await page.route('**/v1/public/locations/*/shop/pickups', (route) => {
    const slug = new URL(route.request().url()).pathname.split('/')[4];
    if (slug !== 'studio' && slug !== 'centrum') return route.fulfill({ status: 404, json: {} });
    // The dearer salon hands the parcel over a day earlier.
    const day = new Date(Date.now() + (slug === 'studio' ? 2 : 1) * 86400000)
      .toISOString()
      .slice(0, 10);
    return route.fulfill({
      json: {
        timezone: 'UTC',
        days: [{ date: day, slots: [{ time: '15:00', pickupAt: day + 'T15:00:00.000Z' }] }],
      },
    });
  });
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({
      json: {
        items: [
          { slug: 'studio', name: 'Studio L', distanceKm: 2, timezone: 'Europe/Warsaw' },
          { slug: 'centrum', name: 'Salon Centrum', distanceKm: 5, timezone: 'Europe/Warsaw' },
        ],
      },
    }),
  );
  await page.goto(app.url);

  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await page.getByRole('button', { name: /^Pasta matowa,/ }).click();
  await page.getByText('100 ml', { exact: true }).click();
  await expect(rows(page)).toHaveCount(4);
}
const rows = (page: Page) => page.getByRole('radiogroup', { name: w.where }).getByRole('radio');
const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('the sellers go by the whole sum, with the firm behind each', async ({ page }, info) => {
  await open(page);
  const list = rows(page);
  await expect(list.nth(0)).toBeChecked();
  await expect(list.nth(0)).toContainText('Studio L');
  await expect(list.nth(0)).toContainText('Sprzedawca · Studio L Anna Nowak');
  await expect(list.nth(1)).toContainText('41 zł');
  await expect(list.nth(1)).toContainText(s.pickup);
  // 36,90 is the lowest price and the third sum.
  await expect(list.nth(2)).toContainText(/36,90\szł \+ kurier 14,99\szł/);
  await expect(list.nth(2)).toContainText(/51,89\szł/);
  await expect(list.nth(3)).toContainText(/55,99\szł/);
  await expect(page.getByText('Mini Salon')).toHaveCount(0);
  await expect(page.getByText(s.bySum)).toBeVisible();
  await page.screenshot({ path: info.outputPath('total.png') });

  await list.nth(2).click();
  await expect(list.nth(2)).toBeChecked();
  const button = page.getByRole('button', { name: /^Do koszyka · 51,89/ });
  await expect(button).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await enlargeText(page.getByText(s.bySum));
  expect(await fits(page)).toBe(true);
  await button.click();
  // The basket opens with the courier of that seller already chosen.
  await expect(page.getByRole('dialog')).toContainText(/14,99/);
});

test('the fastest is the salon that hands it over first, the courier says no day', async ({
  page,
}, info) => {
  await open(page);
  await chip(page, s.fastest).click();
  const list = rows(page);
  await expect(list.nth(0)).toContainText('Salon Centrum');
  await expect(list.nth(0)).toContainText(fill(s.from, { when: 'jutro, 15:00' }));
  await expect(list.nth(1)).toContainText('Studio L');
  await expect(list.nth(2)).toContainText(s.courierTime);
  await expect(page.getByText(s.byTime)).toBeVisible();
  await page.screenshot({ path: info.outputPath('fastest.png') });
  await chip(page, w.nearest).click();
  await expect(list.nth(0)).toContainText('Studio L');
  await expect(list.nth(0)).toContainText('2,0 km');
  await expect(page.getByText(s.byDistance)).toBeVisible();
});
