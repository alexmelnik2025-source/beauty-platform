import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { addressWords } from '../../mobile-client/src/locales/marketAddress';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, locale: 'pl-PL', isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const id = 'c056fdc5-7d3e-4541-9172-0391f2135825';
const foreign = '7594f9bd-2b89-4850-a9e1-62847aff9335';
const product = {
  id,
  name: 'Serum',
  category: 'hair_care',
  fromPriceGrosze: 2500,
  offers: ['Park', 'Luna', 'Park'].map((name, i) => ({
    salon: { name, slug: name.toLowerCase(), city: 'Warszawa', addressLine: 'Polna 2' },
    productId: 'p' + i,
    marketOfferId: 'm' + i,
    available: true,
    currency: 'PLN',
    fulfillment: ['pickup_at_salon'],
    variantLabel: i === 2 ? '200 ml' : '100 ml',
    priceGrosze: 2500 + 500 * i,
  })),
};
const countries = [
  { country: 'PL', name: 'Polska', currency: 'PLN', currencyPrecision: 2, defaultLanguage: 'pl' },
];
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/market/countries', (r) =>
    r.fulfill({ json: { countries, selection: null } }),
  );
});

test('salon stock stays separate from a shared Market card, its live sizes, EAN search and favorites', async ({
  page,
}) => {
  const words = marketWords.pl;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await recentMarketSalons(page, { slug: 'park', name: 'Park' });
  await page.route('**/v1/public/locations/park/products', (r) =>
    r.fulfill({
      json: salonStock([
        {
          id: 'private',
          name: 'Balsam',
          category: 'hair_care',
          inMarketplace: false,
          available: true,
          priceGrosze: 1500,
        },
      ]),
    }),
  );
  const searches: string[] = [];
  await page.route('**/v1/public/shop/products?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    expect(params.get('country')).toBe('PL');
    searches.push(params.get('q') ?? '');
    return r.fulfill({
      json: {
        products: [{ ...product, offers: product.offers.slice(0, 2) }],
        page: 1,
        pageSize: 24,
        total: 1,
      },
    });
  });
  let details = 0;
  await page.route('**/v1/public/shop/products/' + id + '?country=PL', (r) => {
    details++;
    return r.fulfill({ json: product });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  const privateCard = page.getByRole('button', { name: /^Balsam,/ });
  await expect(privateCard).toBeVisible();
  expect(searches).toEqual([]);
  await button(words.allSalons).click();
  const card = page.getByRole('button', { name: /^Serum,/ });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('w 2 salonach');
  await expect(privateCard).toHaveCount(0);
  await page.getByRole('searchbox', { name: pl.shop.search }).fill('12345678');
  await expect.poll(() => searches).toEqual(['', '12345678']);
  await card.click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await button('200 ml').click();
  await expect(button('Do koszyka · 35 zł')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await button(words.save + ': Serum').click();
  await button(pl.shop.backToShop).click();
  await button(words.saved).click();
  await expect(card).toBeVisible();
  expect(details).toBe(2);
  await button(words.mySalon).click();
  await expect(privateCard).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('a foreign link cannot change the buyer country or reuse a saved product', async ({
  page,
}) => {
  await page.addInitScript(
    (id) => localStorage.setItem('beauty.market.saved', JSON.stringify(['catalog-' + id])),
    foreign,
  );
  const reads: string[] = [];
  await page.route('**/v1/public/shop/products?*', (r) =>
    r.fulfill({ json: { products: [], page: 1, pageSize: 24, total: 0 } }),
  );
  await page.route('**/v1/public/shop/products/' + foreign + '*', (r) => {
    const query = new URL(r.request().url()).search;
    reads.push(query);
    return query === '?country=PL'
      ? r.fulfill({ status: 404, json: {} })
      : r.fulfill({ json: { ...product, id: foreign } });
  });
  await page.goto(app.url + '/market/products/' + foreign + '?country=LV');
  await expect(page.getByRole('alert')).toHaveText(addressWords.pl.unavailableItems);
  await expect(page.getByText('Serum')).toHaveCount(0);
  await page.getByRole('button', { name: pl.shop.backToShop, exact: true }).click();
  await page.getByRole('button', { name: marketWords.pl.saved, exact: true }).click();
  await expect(page.getByText(marketWords.pl.noSaved)).toBeVisible();
  expect(reads).toEqual(['?country=PL', '?country=PL']);
});

test('changing country clears every page and blocks the previous basket even for the same currency', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.route('**/v1/client/market/countries', (r) =>
    r.fulfill({
      json: {
        selection: null,
        countries: ['LV', 'LT'].map((country) => ({
          ...countries[0],
          country,
          currency: 'EUR',
          addressFields: ['street', 'city', 'postalCode'],
        })),
      },
    }),
  );
  const reads: string[] = [];
  await page.route('**/v1/public/shop/products?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    const country = params.get('country');
    const page = Number(params.get('page'));
    reads.push(country + '-' + page);
    const offer = { ...product.offers[0], currency: 'EUR', productId: 'local-' + page };
    return r.fulfill({
      json: {
        page,
        pageSize: 1,
        total: country === 'LV' ? 2 : 0,
        products:
          country === 'LV'
            ? [{ ...product, id: 'card-' + page, name: 'Serum ' + page, offers: [offer] }]
            : [],
      },
    });
  });
  const w = addressWords.pl;
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await button(marketWords.pl.allSalons).click();
  await button(w.choose).click();
  await button('Łotwa').click();
  await button(w.save).click();
  await button(pl.shop.more).click();
  await expect(page.getByRole('button', { name: /^Serum [12],/ })).toHaveCount(2);
  await button('Dodaj do koszyka: Serum 2, Park').click();
  await button('Łotwa · EUR').click();
  await button('Litwa').click();
  await button(w.confirm).click();
  await expect(page.getByText(pl.shop.empty)).toBeVisible();
  expect(reads).toEqual(['LV-1', 'LV-2', 'LT-1']);
  await expect(page.getByRole('button', { name: /^Serum [12],/ })).toHaveCount(0);
  await button('Koszyk, 1').click();
  await expect(page.getByRole('dialog').getByText(w.unavailableItems)).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Serum 2,/ })).toHaveCount(0);
});
