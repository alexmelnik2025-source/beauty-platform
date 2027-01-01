import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-client/src/i18n';
import { basketWords } from '../../mobile-client/src/locales/basketWords';
import { addressWords } from '../../mobile-client/src/locales/marketAddress';
import { pl } from '../../mobile-client/src/locales/pl';
import { marketWords } from '../../mobile-client/src/screens/marketWords';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { openClientTab } from './client-tabs';
import {
  cartSlot,
  chooseCartSlot,
  mockCartSchedule,
  recentMarketSalons,
  salonStock,
} from './market-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, locale: 'pl-PL', isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const words = basketWords.pl;
const salon = { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Prosta 1' };
const person = { id: 'client', email: 'client@example.test', locale: 'pl' };
const countries = [
  { country: 'PL', name: 'Polska', currency: 'PLN', currencyPrecision: 2, defaultLanguage: 'pl' },
];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
const row = (page: Page, price: string, name = 'Krem') =>
  button(page, name + ', Studio, ' + price + ' zł');
const total = (page: Page) =>
  sheet(page)
    .getByText(/^Do zapłaty (w salonie|przy odbiorze)$/)
    .locator('..');
const submit = (page: Page) => button(page, basketParts.pl.order);

type Item = { id: string; name: string; available: boolean; priceGrosze: number };
type Shop = { items: Item[]; status: number; shippingPriceGrosze?: number };

/** A signed-in client and one salon whose stock the test can change at any moment. */
async function open(
  page: Page,
  more: Partial<Shop> = {},
  /** Answers of the shared shop: the Market asks for it as soon as it opens. */
  market = async () => {},
) {
  const shop: Shop = {
    status: 200,
    items: [{ id: 'cream', name: 'Krem', available: true, priceGrosze: 2500 }],
    ...more,
  };
  const orders: { items: unknown }[] = [];
  await recentMarketSalons(page, salon);
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'vf10'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/me', (r) => r.fulfill({ json: person }));
  await page.route('**/v1/client/me/contact', (r) =>
    r.fulfill({ json: { email: person.email, phone: '+48600100200', name: 'Jan Nowak' } }),
  );
  await page.route('**/v1/client/market', (r) =>
    r.fulfill({ json: { countries, selection: null } }),
  );
  for (const path of ['appointments?scope=*', 'waitlist', 'favorites'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
  await page.route('**/v1/public/locations/studio/products*', (r) =>
    r.fulfill({
      status: shop.status,
      json: {
        ...salonStock(shop.items.map((item) => ({ ...item, category: 'hair_care' }))),
        ...(shop.shippingPriceGrosze && {
          fulfillment: ['pickup_at_salon', 'shipping'],
          shippingPriceGrosze: shop.shippingPriceGrosze,
        }),
      },
    }),
  );
  await mockCartSchedule(page, salon.slug);
  await page.route('**/v1/client/locations/studio/shop/*', (r) => {
    const body = r.request().postDataJSON();
    orders.push(body);
    return r.fulfill({
      status: 201,
      json: {
        id: 'order',
        ...(r.request().url().endsWith('/pickups') && { pickupAt: cartSlot.pickupAt }),
        pickupTimezone: 'Europe/Warsaw',
        currency: 'PLN',
        totalGrosze: 1,
        items: [{ productId: 'cream', name: 'Krem', quantity: 2 }],
      },
    });
  });
  await market();
  await page.goto(app.url);
  await openClientTab(page, 'market');
  for (const item of shop.items)
    await button(page, 'Dodaj do koszyka: ' + item.name + ', Studio').click();
  return { shop, orders };
}

for (const [direction, grosze, price, double] of [
  ['up', 3000, '30', '60'],
  ['down', 1900, '19', '38'],
] as const) {
  test(
    'a price that went ' + direction + ' is shown before the order is placed',
    async ({ page }) => {
      const { shop, orders } = await open(page);
      await button(page, 'Koszyk, 1').click();
      await button(page, 'Zwiększ ilość: Krem, Studio').click();
      await expect(row(page, '50')).toBeVisible();
      await chooseCartSlot(page);
      shop.items[0]!.priceGrosze = grosze;
      await submit(page).click();
      await expect(sheet(page).getByText(words.totalChanged)).toBeVisible();
      await expect(
        sheet(page).getByText(fill(words.priceChanged, { before: '25 zł', now: price + ' zł' })),
      ).toBeVisible();
      await expect(row(page, double)).toBeVisible();
      await expect(total(page)).toContainText(double + ' zł');
      expect(orders).toEqual([]);
      // The chosen pickup time and the quantity survive, so a second tap is enough.
      await submit(page).click();
      await expect(sheet(page).getByRole('status')).toContainText('10:15 (±15 min)');
      expect(orders).toEqual([
        expect.objectContaining({ items: [{ productId: 'cream', quantity: 2 }] }),
      ]);
    },
  );
}

test('reopening the basket reads the current name, price and photo', async ({ page }) => {
  const { shop } = await open(page);
  Object.assign(shop.items[0]!, { name: 'Krem nowy', priceGrosze: 3000, photoId: 'new-photo' });
  const photo = page.waitForRequest('**/v1/public/photos/new-photo');
  await button(page, 'Koszyk, 1').click();
  await expect(row(page, '30', 'Krem nowy')).toBeVisible();
  await photo;
  await expect(total(page)).toContainText('30 zł');
});

test('a sold-out product stays marked in the basket and blocks the order until removed', async ({
  page,
}) => {
  const { shop, orders } = await open(page, {
    items: ['Krem', 'Serum'].map((name, i) => ({
      id: 'p' + i,
      name,
      available: true,
      priceGrosze: 2500,
    })),
  });
  await button(page, 'Koszyk, 2').click();
  await button(page, 'Zwiększ ilość: Serum, Studio').click();
  await chooseCartSlot(page);
  shop.items[0]!.available = false;
  await submit(page).click();
  await expect(sheet(page).getByText(words.soldOut)).toBeVisible();
  await expect(sheet(page).getByText(pl.shop.soldOut, { exact: true })).toHaveCount(1);
  await expect(row(page, '50', 'Serum')).toBeVisible();
  await expect(submit(page)).toBeDisabled();
  expect(orders).toEqual([]);
  await button(page, 'Usuń z koszyka: Krem, Studio').click();
  await expect(submit(page)).toBeEnabled();
  await submit(page).click();
  await expect(sheet(page).getByRole('status')).toContainText('10:15 (±15 min)');
  expect(orders).toEqual([expect.objectContaining({ items: [{ productId: 'p1', quantity: 2 }] })]);
});

test('a product the salon withdrew is marked as sold out', async ({ page }) => {
  const { shop } = await open(page);
  shop.items = [];
  await button(page, 'Koszyk, 1').click();
  await expect(sheet(page).getByText(words.soldOut)).toBeVisible();
  await expect(button(page, basketParts.pl.chooseTime)).toBeDisabled();
});

test('no order is sent when the current price cannot be read', async ({ page }) => {
  const { shop, orders } = await open(page);
  await button(page, 'Koszyk, 1').click();
  await chooseCartSlot(page);
  shop.status = 503;
  await submit(page).click();
  await expect(sheet(page).getByText(pl.error.network)).toBeVisible();
  expect(orders).toEqual([]);
  shop.status = 200;
  await submit(page).click();
  await expect(sheet(page).getByRole('status')).toContainText('10:15 (±15 min)');
  expect(orders).toHaveLength(1);
});

test('a new courier fee is shown before the order is placed', async ({ page }) => {
  const { shop, orders } = await open(page, { shippingPriceGrosze: 1500 });
  await button(page, 'Koszyk, 1').click();
  await button(page, marketWords.pl.courier).click();
  await sheet(page).getByLabel(pl.shipping.street, { exact: true }).fill('Polna 2');
  await sheet(page).getByLabel(pl.shipping.postalCode, { exact: true }).fill('00-001');
  await sheet(page).getByLabel(pl.shipping.city, { exact: true }).fill('Warszawa');
  await expect(total(page)).toContainText('40 zł');
  shop.shippingPriceGrosze = 2000;
  await submit(page).click();
  await expect(sheet(page).getByText(words.totalChanged).filter({ visible: true })).toBeVisible();
  await expect(total(page)).toContainText('45 zł');
  expect(orders).toEqual([]);
  await submit(page).click();
  await expect(sheet(page).getByRole('status')).toContainText(pl.shipping.done);
  expect(orders).toHaveLength(1);
});

test('a general Market product follows its own card', async ({ page }) => {
  const id = 'c056fdc5-7d3e-4541-9172-0391f2135825';
  const card = {
    id,
    name: 'Serum',
    category: 'hair_care',
    fromPriceGrosze: 2500,
    offers: [
      {
        salon,
        productId: 'local',
        marketOfferId: 'offer',
        available: true,
        currency: 'PLN',
        priceGrosze: 2500,
        fulfillment: ['pickup_at_salon'],
      },
    ],
  };
  let status = 200;
  await open(page, { items: [] }, async () => {
    await page.route('**/v1/public/shop/products?*', (r) =>
      r.fulfill({ json: { products: [card], page: 1, pageSize: 24, total: 1 } }),
    );
    await page.route('**/v1/public/shop/products/' + id + '?country=PL', (r) =>
      r.fulfill({
        status,
        json: { ...card, offers: [{ ...card.offers[0], priceGrosze: 3000 }] },
      }),
    );
  });
  await button(page, 'Dodaj do koszyka: Serum, Studio').click();
  await button(page, 'Koszyk, 1').click();
  await expect(row(page, '30', 'Serum')).toBeVisible();
  await button(page, 'Zamknij koszyk').click();
  status = 404;
  await button(page, 'Koszyk, 1').click();
  await expect(sheet(page).getByText(words.soldOut)).toBeVisible();
});

test('after sign-in the basket waits for the country and offers a retry when it fails', async ({
  page,
}) => {
  await recentMarketSalons(page, salon);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/market/countries', (r) =>
    r.fulfill({ json: { countries, selection: null } }),
  );
  await page.route('**/v1/public/locations/studio/products*', (r) =>
    r.fulfill({
      json: salonStock([{ id: 'cream', name: 'Krem', available: true, priceGrosze: 2500 }]),
    }),
  );
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.route('**/v1/client/auth/verify', (r) =>
    r.fulfill({ json: { person, token: 'vf10' } }),
  );
  for (const path of ['appointments?scope=*', 'waitlist', 'favorites'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [] } }));
  let answer = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  let reads = 0;
  await page.route('**/v1/client/market', async (r) => {
    if (reads++) return r.fulfill({ json: { countries, selection: null } });
    await slow;
    return r.fulfill({ status: 503, json: {} });
  });
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(page, 'Dodaj do koszyka: Krem, Studio').click();
  await button(page, 'Koszyk, 1').click();
  await button(page, 'Zwiększ ilość: Krem, Studio').click();
  await button(page, 'Zamknij koszyk').click();
  await openClientTab(page, 'profile');
  await page.getByRole('textbox', { name: pl.signIn.email }).fill(person.email);
  await button(page, pl.signIn.sendCode).click();
  await page.getByRole('textbox', { name: pl.signIn.code }).fill('234567');
  await button(page, pl.signIn.confirm).click();
  await expect(page.getByText(person.email, { exact: true })).toBeVisible();
  await openClientTab(page, 'market');
  await button(page, 'Koszyk, 2').click();
  // Slow: the product is listed, neither refused nor ready to order.
  await expect(sheet(page).getByText('Krem × 2')).toBeVisible();
  await expect(sheet(page).getByText(addressWords.pl.unavailableItems)).toHaveCount(0);
  for (const name of [basketParts.pl.order, basketParts.pl.chooseTime])
    await expect(button(page, name)).toHaveCount(0);
  answer();
  await expect(sheet(page).getByText(words.countryFailed)).toBeVisible();
  await expect(sheet(page).getByText('Krem × 2')).toBeVisible();
  await expect(sheet(page).getByText(addressWords.pl.unavailableItems)).toHaveCount(0);
  await sheet(page).getByRole('button', { name: pl.retry, exact: true }).click();
  await expect(row(page, '50')).toBeVisible();
  await expect(button(page, basketParts.pl.chooseTime)).toBeVisible();
});

test('a client without a chosen country is asked for one instead of being refused', async ({
  page,
}) => {
  const choices = [
    ...countries,
    { ...countries[0], country: 'LV', name: 'Latvija', currency: 'EUR' },
  ].map((c) => ({ ...c, addressFields: ['street', 'city', 'postalCode'] }));
  await open(page);
  // The session ends, and the next person on this phone has not chosen a country.
  await page.route('**/v1/client/market/countries', (r) =>
    r.fulfill({ json: { countries: choices, selection: null } }),
  );
  await page.route('**/v1/client/waitlist', (r) =>
    r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Expired' } } }),
  );
  await openClientTab(page, 'visits');
  await expect(page.getByText(pl.discovery.emptyVisits)).toBeVisible();
  await openClientTab(page, 'market');
  await button(page, 'Koszyk, 1').click();
  await expect(sheet(page).getByText('Krem × 1')).toBeVisible();
  await expect(sheet(page).getByText(addressWords.pl.unavailableItems)).toHaveCount(0);
  for (const name of [basketParts.pl.order, basketParts.pl.chooseTime])
    await expect(button(page, name)).toHaveCount(0);
  await sheet(page).getByRole('button', { name: addressWords.pl.choose, exact: true }).click();
  await button(page, addressWords.pl.choose).click();
  await button(page, 'Polska').click();
  await button(page, addressWords.pl.save).click();
  await button(page, 'Koszyk, 1').click();
  await expect(row(page, '25')).toBeVisible();
});

test('a guest can resend an unanswered order that itself took the last piece', async ({ page }) => {
  const stock = { id: 'cream', name: 'Krem', available: true, priceGrosze: 2500 };
  await recentMarketSalons(page, salon);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/v1/client/market/countries', (r) =>
    r.fulfill({ json: { countries, selection: null } }),
  );
  await page.route('**/v1/public/locations/studio/products*', (r) =>
    r.fulfill({ json: salonStock([stock]) }),
  );
  await page.route('**/v1/public/locations/studio/shop/orders/code', (r) =>
    r.fulfill({ json: {} }),
  );
  await mockCartSchedule(page, salon.slug);
  const keys: (string | undefined)[] = [];
  await page.route('**/v1/public/locations/studio/shop/pickups', (r) => {
    if (r.request().method() === 'GET') return r.fallback();
    keys.push(r.request().headers()['idempotency-key']);
    // The salon took the order, but the answer was lost on the way.
    stock.available = false;
    if (keys.length === 1) return r.abort();
    return r.fulfill({
      status: 201,
      json: {
        id: 'order',
        pickupAt: cartSlot.pickupAt,
        pickupTimezone: 'Europe/Warsaw',
        currency: 'PLN',
        totalGrosze: 2500,
        items: [{ productId: 'cream', name: 'Krem', quantity: 1 }],
      },
    });
  });
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(page, 'Dodaj do koszyka: Krem, Studio').click();
  await button(page, 'Koszyk, 1').click();
  await chooseCartSlot(page);
  await sheet(page).getByRole('textbox', { name: pl.signIn.email }).fill(person.email);
  await sheet(page).getByRole('button', { name: pl.signIn.sendCode, exact: true }).click();
  await sheet(page).getByRole('textbox', { name: pl.signIn.code }).fill('234567');
  await submit(page).click();
  await expect(sheet(page).getByText(pl.error.network)).toBeVisible();
  await submit(page).click();
  await expect(sheet(page).getByRole('status')).toContainText('10:15 (±15 min)');
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});
