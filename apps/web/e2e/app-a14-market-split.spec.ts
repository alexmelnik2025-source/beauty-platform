import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { addressWords } from '../../mobile-client/src/locales/marketAddress';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { openClientTab } from './client-tabs';
import { mockMarketSalon, recentMarketSalons, salonStock } from './market-fixture';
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
          name: country === 'LV' ? 'Łotwa' : 'Litwa',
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

const cream = { id: 'cream', name: 'Krem', available: true, priceGrosze: 2500 };
const salon = { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Prosta 1' };
const person = { id: 'client', email: 'client@example.test', locale: 'pl' };

async function account(page: Page) {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'a14-test'));
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
}

test('the guest basket keeps its seller and quantity on sign-in and session expiry, but the address disappears', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await recentMarketSalons(page, salon);
  await page.route('**/v1/public/locations/studio/products*', (r) =>
    r.fulfill({ json: salonStock([cream]) }),
  );
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.route('**/v1/client/auth/verify', (r) =>
    r.fulfill({ json: { person, token: 'a14-test' } }),
  );
  await page.route('**/v1/client/market', (r) =>
    r.fulfill({
      json: {
        countries,
        selection: {
          country: 'PL',
          address: {
            city: 'Kraków',
            street: 'Polna 5',
            postalCode: '31-001',
            phone: '+48501234567',
          },
        },
      },
    }),
  );
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
  for (const path of ['appointments?scope=*', 'waitlist', 'favorites'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button('Dodaj do koszyka: Krem, Studio').click();
  await openClientTab(page, 'profile');
  await page.getByRole('textbox', { name: pl.signIn.email }).fill(person.email);
  await button(pl.signIn.sendCode).click();
  await page.getByRole('textbox', { name: pl.signIn.code }).fill('234567');
  await button(pl.signIn.confirm).click();
  await expect(page.getByText(person.email, { exact: true })).toBeVisible();
  await openClientTab(page, 'market');
  await expect(button('Polska · Kraków · PLN')).toBeVisible();
  const checkBasket = async () => {
    await button('Koszyk, 1').click();
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Krem, Studio, 25 zł' }),
    ).toBeVisible();
    await button('Zamknij koszyk').click();
  };
  await checkBasket();
  await page.route('**/v1/client/waitlist', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Expired' } } }),
  );
  await openClientTab(page, 'visits');
  await expect(page.getByText(pl.discovery.emptyVisits)).toBeVisible();
  await openClientTab(page, 'market');
  await expect(button(addressWords.pl.choose)).toBeVisible();
  await expect(page.getByText(/Kraków/)).toHaveCount(0);
  await checkBasket();
});

async function twoMarkets(page: Page, signedIn: boolean) {
  if (signedIn) await account(page);
  const choices = [
    ...countries,
    { ...countries[0], country: 'LV', name: 'Latvija', currency: 'EUR' },
  ].map((c) => ({ ...c, addressFields: ['street', 'city', 'postalCode'] }));
  const reads: string[] = [];
  const writes: unknown[] = [];
  await page.route('**/v1/client/market' + (signedIn ? '' : '/countries'), (r) => {
    const selection = r.request().method() === 'PUT' ? r.request().postDataJSON() : null;
    if (selection) writes.push(selection);
    return r.fulfill({ json: { countries: choices, selection } });
  });
  await page.route('**/v1/public/locations/studio/products*', (r) => {
    const country = new URL(r.request().url()).searchParams.get('country');
    reads.push(country ?? '');
    return country === 'PL'
      ? r.fulfill({ json: { ...salonStock([cream]), fulfillment: ['shipping'] } })
      : r.fulfill({ status: 400, json: {} });
  });
  return async () => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(addressWords.pl.choose).click();
    expect(reads).toEqual([]);
    await button('Polska').click();
    await button(addressWords.pl.save).click();
    await expect.poll(() => reads).toEqual(['PL']);
    expect(writes).toEqual(signedIn ? [{ country: 'PL', address: null }] : []);
  };
}

for (const signedIn of [false, true]) {
  test(
    'salon shop waits for the country of a ' + (signedIn ? 'signed-in client' : 'guest'),
    async ({ page }) => {
      const choose = await twoMarkets(page, signedIn);
      await mockMarketSalon(page, salon);
      await page.goto(app.url + '/pl/b/studio');
      await page.getByRole('button', { name: pl.shop.title, exact: true }).click();
      await choose();
      await expect(page.getByRole('button', { name: /^Krem,/ })).toBeVisible();
    },
  );
}

test('a completed visit offers delivery after the client selects a country', async ({ page }) => {
  const choose = await twoMarkets(page, true);
  const visit = {
    id: 'visit',
    salon,
    status: 'completed',
    date: '2026-10-02',
    time: '10:00',
    start: '2026-10-02T08:00:00Z',
    end: '2026-10-02T08:30:00Z',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    service: { id: 'cut', name: 'Classic', durationMinutes: 30, priceGrosze: 8000 },
    staff: { id: 'ola', displayName: 'Ola' },
    coupons: [],
    discountGrosze: 0,
  };
  for (const [path, json] of Object.entries({
    'me/summary': { completed: 1, salons: 1, spent: [], firstVisitAt: visit.start },
    waitlist: { items: [] },
    'appointments?scope=upcoming': { items: [] },
    'appointments?scope=past': { items: [visit] },
    'appointments/visit': visit,
    'appointments/visit/photos': { items: [] },
    'appointments/visit/review': { canReview: true, review: null },
    'appointments/visit/products': { reservations: [], available: [], canChange: false },
    'appointments/visit/products/used': { currency: 'PLN', products: [cream] },
  }))
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json }));
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Minione' }).click();
  await page.getByRole('button', { name: '10:00 Classic, Studio' }).click();
  await choose();
  await expect(page.getByRole('button', { name: 'Zamów z dostawą: Krem' })).toBeVisible();
});

test('typing a search keeps the price limit even when only a more expensive offer matches', async ({
  page,
}) => {
  const words = marketWords.pl;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.route('**/v1/public/shop/products?*', (r) => {
    const query = new URL(r.request().url()).searchParams.get('q');
    const offers = query ? product.offers.slice(1, 2) : product.offers.slice(0, 2);
    return r.fulfill({
      json: { products: [{ ...product, offers }], total: 1, page: 1, pageSize: 24 },
    });
  });
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(words.allSalons).click();
  await button(pl.shop.all).click();
  await button(words.filters).click();
  const high = page.getByRole('slider', { name: words.price + ' ' + words.max });
  await high.press('Home');
  await expect(high).toHaveValue('2500');
  await page.getByRole('button', { name: /^Pokaż 1 produkt/ }).click();
  const search = page.getByRole('searchbox', { name: pl.shop.search });
  await search.pressSequentially('Se');
  await expect(page.getByText(pl.shop.noMatch)).toBeVisible();
  await button(words.filters).click();
  await expect(high).toHaveValue('2500');
  await button(pl.salon.back).click();
  await search.fill('');
  await expect(page.getByRole('button', { name: /^Serum,/ })).toContainText('25 zł');
});

test('B08 returns to the same catalog row at double text size', async ({ page }) => {
  await recentMarketSalons(page, salon);
  const items = Array.from({ length: 12 }, (_, i) => ({
    ...cream,
    id: String(i),
    name: 'Cream ' + i,
    category: 'hair_care',
  }));
  await page.route('**/v1/public/locations/studio/products', (r) =>
    r.fulfill({ json: salonStock(items) }),
  );
  await page.goto(app.url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await openClientTab(page, 'market');
  await page.getByRole('button', { name: pl.shop.all, exact: true }).click();
  const card = page.getByRole('button', { name: /^Cream 3,/ });
  await card.scrollIntoViewIfNeeded();
  const top = () => card.evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await card.click();
  await expect(page.getByRole('heading', { name: 'Cream 3' })).toBeVisible();
  await page.getByRole('button', { name: pl.shop.backToShop, exact: true }).click();
  await expect(card).toBeInViewport();
  await expect.poll(top).toBeCloseTo(before, 0);
});

for (const [filter, label] of [
  ['brand', 'Alpha'],
  ['salon', 'Park'],
] as const)
  test('B08 search keeps the active ' + filter + ' filter removable', async ({ page }) => {
    const words = marketWords.pl;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.route('**/v1/public/shop/products?*', (r) => {
      const search = new URL(r.request().url()).searchParams.get('q');
      const products = search
        ? [{ ...product, name: 'Oil', offers: product.offers.slice(1, 2) }]
        : [
            { ...product, brand: 'Alpha' },
            { ...product, id: foreign, name: 'Mask', brand: 'Beta' },
          ];
      return r.fulfill({ json: { products, total: products.length, page: 1, pageSize: 24 } });
    });
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openClientTab(page, 'market');
    await button(words.allSalons).click();
    await button(pl.shop.all).click();
    await button(words[filter]).click();
    await button(words[filter] + ', ' + label).click();
    const search = page.getByRole('searchbox', { name: pl.shop.search });
    await search.fill('Oil');
    await expect(page.getByText(pl.shop.noMatch)).toBeVisible();
    await button(words[filter] + ', ' + label).click();
    await button(words[filter] + ', ' + pl.shop.all).click();
    await expect(search).toHaveValue('Oil');
    await expect(page.getByRole('button', { name: /^Oil,/ })).toBeVisible();
  });
