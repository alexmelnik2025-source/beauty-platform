import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { cartText } from '../../mobile-client/src/shop';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { productCount } from '../../mobile-client/src/screens/marketWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { openClientTab, putAside } from './client-tabs';
import {
  recentMarketSalons,
  openSalonProductFromMarket,
  mockMarketSalon,
  salonStock,
  publishSalonStock,
} from './market-fixture';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const salon = { slug: 'studio', name: 'Studio', addressLine: 'Prosta 5', city: 'Warszawa' };
const product = {
  id: 'serum',
  name: 'Serum',
  priceGrosze: 4900,
  available: true,
  photoId: null,
  brand: null,
};
const reservation = {
  id: 'pickup',
  productId: product.id,
  name: product.name,
  quantity: 1,
  status: 'reserved',
  unitPriceGrosze: 4900,
  totalGrosze: 4900,
};
const pickupUrl = '**/v1/client/appointments/upcoming/products';
const shopUrl = '**/v1/public/locations/' + salon.slug + '/products';
function pickup(reserved: boolean) {
  return {
    currency: 'PLN',
    canChange: true,
    available: [product],
    reservations: reserved ? [reservation] : [],
    totalGrosze: reserved ? 4900 : 0,
  };
}

async function signedIn(page: Page, scope: 'upcoming' | 'past', locale = 'pl') {
  const past = scope === 'past';
  const start = new Date(Date.now() + (past ? -7 : 7) * 86400000).toISOString();
  const visit = {
    id: scope,
    salon,
    start,
    date: start.slice(0, 10),
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    status: past ? 'completed' : 'confirmed',
    coupons: [],
    discountGrosze: 0,
    service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 },
    staff: { id: 'ola', displayName: 'Ola' },
    canChangeWishes: false,
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { email: 'client@example.com', locale } }),
  );
  await page.route('**/v1/client/me/summary', (r) => r.fulfill({ json: { completed: 0 } }));
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/appointments?scope=*', (r) =>
    r.fulfill({ json: { items: r.request().url().endsWith(scope) ? [visit] : [] } }),
  );
  await page.route('**/v1/client/appointments/' + scope, (r) => r.fulfill({ json: visit }));
  await page.route('**/v1/client/appointments/*/review', (r) =>
    r.fulfill({ json: { canReview: false, review: null } }),
  );
  await page.route('**/v1/client/appointments/*/photos', (r) => r.fulfill({ json: { items: [] } }));
}

// Hold the response until both browser taps and the disabled-state assertion have finished.
function delayedResponse() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}
async function doubleTap(button: Locator, calls: () => number) {
  await button.dblclick();
  await expect(button).toBeDisabled();
  await expect.poll(calls).toBe(1);
}
const retryName = /^Spróbuj ponownie/;

test('a failed shared shop shows nothing and a retry loads both salons', async ({ page }) => {
  await recentMarketSalons(page, salon, { slug: 'second', name: 'Second' });
  await page.route(shopUrl, (r) => r.fulfill({ json: salonStock([product]) }));
  let reads = 0;
  await page.route('**/v1/public/locations/second/products', (r) =>
    ++reads === 1
      ? r.abort('connectionreset')
      : r.fulfill({ json: salonStock([{ ...product, id: 'mask', name: 'Maska' }]) }),
  );
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  await expect(page.getByRole('button', { name: /^Serum,/ })).toHaveCount(0);
  await page.getByRole('button', { name: pl.retry }).click();
  await expect(page.getByRole('button', { name: /^Maska,/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Serum,/ })).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(2);
});

test('a lost shop confirmation is reconciled without reserving a second piece', async ({
  page,
}) => {
  await signedIn(page, 'upcoming');
  await page.route('**/v1/client/favorites', (r) => r.fulfill({ json: { items: [] } }));
  const response = delayedResponse();
  await publishSalonStock(page, salon);
  let writes = 0;
  await page.route(shopUrl, (r) => r.fulfill({ json: salonStock([product]) }));
  await page.route(pickupUrl, async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: pickup(writes > 0) });
    expect(r.request().postDataJSON()).toEqual({ productId: product.id, quantity: 1 });
    writes++;
    await response.wait;
    return r.abort('connectionreset');
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.market, exact: true }).click();
  await page.getByRole('button', { name: /^Serum,/ }).click();
  await mockMarketSalon(page, salon);
  await openSalonProductFromMarket(page, salon.name, /^Serum,/);
  const reserve = page.getByRole('button', { name: /^Odbiorę przy wizycie/ });
  await doubleTap(reserve, () => writes);
  response.release();
  const retry = page.getByRole('button', { name: retryName });
  await expect(retry.locator('..').getByRole('alert')).toHaveText(pl.error.network);
  await retry.click();
  await expect(page.getByRole('alert')).toContainText('Odłożone na wizytę');
  expect(writes).toBe(1);
});

test('adding and cancelling a visit product survive a failed refresh and retry once', async ({
  page,
}) => {
  await signedIn(page, 'upcoming');
  const reserve = delayedResponse();
  const cancel = delayedResponse();
  let posts = 0,
    deletes = 0,
    reserved = false,
    offline = false;
  await page.route(pickupUrl, async (r) => {
    if (r.request().method() === 'GET')
      return offline ? r.abort('connectionreset') : r.fulfill({ json: pickup(reserved) });
    expect(r.request().postDataJSON()).toEqual({ productId: product.id, quantity: 1 });
    if (++posts === 1) {
      await reserve.wait;
      offline = true;
      return r.abort('connectionreset');
    }
    reserved = true;
    return r.fulfill({ json: pickup(true) });
  });
  await page.route(pickupUrl + '/' + reservation.id, async (r) => {
    expect(r.request().method()).toBe('DELETE');
    if (++deletes === 1) {
      await cancel.wait;
      offline = true;
      return r.abort('connectionreset');
    }
    reserved = false;
    return r.fulfill({ json: pickup(false) });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: /Strzyżenie, Studio/ }).click();
  const card = page.getByRole('region', { name: pl.visitProducts.title });
  await card.getByRole('button', { name: pl.visitProducts.add }).click();
  const picker = page.getByTestId('visit-product-picker');
  const search = picker.getByLabel('Nazwa lub marka');
  await search.fill('xyz');
  await expect(picker.getByText('Nie znaleziono produktów')).toBeVisible();
  await search.fill('  sErU  ');
  for (const [section, label, calls, response] of [
    [picker, pl.visitProducts.reserve, () => posts, reserve],
    [card, pl.visitProducts.giveBack, () => deletes, cancel],
  ] as const) {
    const button = section.getByRole('button', { name: label + ': Serum', exact: true });
    await doubleTap(button, calls);
    response.release();
    const retry = section.getByRole('button', { name: retryName });
    const row = retry.locator('..');
    await expect(row.getByRole('alert')).toHaveText(pl.error.network);
    await expect(retry).toBeEnabled();
    await expect(row.getByText('Serum', { exact: true })).toBeVisible();
    await expect(section.getByRole('progressbar')).toHaveCount(0);
    offline = false;
    await retry.click();
    await expect(section.getByRole('alert')).toHaveCount(0);
    expect(calls()).toBe(2);
    if (section === picker) {
      await expect(picker.getByText('1', { exact: true })).toBeVisible();
      await expect(picker.getByText('Na wizytę: 1 produkt')).toBeVisible();
      await picker.getByRole('button', { name: 'Gotowe' }).click();
    }
  }
  await expect(card.getByRole('button', { name: /^Zrezygnuj/ })).toHaveCount(0);
  await card.getByRole('button', { name: pl.visitProducts.add }).click();
  await expect(search).toHaveValue('');
  await expect(
    picker.getByRole('button', { name: pl.visitProducts.reserve + ': Serum' }),
  ).toBeEnabled();
});

test('used products stay visible after disconnection and can be put aside for the next visit', async ({
  page,
}) => {
  await signedIn(page, 'past');
  const response = delayedResponse();
  let writes = 0,
    offline = false;
  const used = (saved: boolean) => ({
    currency: 'PLN',
    products: [{ ...product, reservedForNext: saved }],
    nextVisit: { date: '2030-01-02', time: '10:00' },
  });
  await page.route('**/v1/client/appointments/past/products', (r) =>
    r.fulfill({ json: { ...pickup(false), canChange: false, available: [] } }),
  );
  await page.route('**/v1/client/appointments/past/products/used', (r) =>
    offline ? r.abort('connectionreset') : r.fulfill({ json: used(false) }),
  );
  await page.route('**/v1/client/appointments/past/products/next', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ productId: product.id, quantity: 1 });
    if (++writes === 1) {
      await response.wait;
      offline = true;
      return r.abort('connectionreset');
    }
    return r.fulfill({ json: used(true) });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Minione' }).click();
  await page.getByRole('button', { name: /Strzyżenie, Studio/ }).click();
  const card = page.getByRole('region', { name: pl.visitProducts.usedTitle });
  await putAside(card, 'Serum').click();
  await doubleTap(
    card.getByRole('button', { name: pl.visitProducts.saveForNext + ': Serum' }),
    () => writes,
  );
  response.release();
  const retry = card.getByRole('button', { name: retryName });
  await expect(retry.locator('..').getByRole('alert')).toHaveText(pl.error.network);
  await expect(retry).toBeEnabled();
  await expect(card.getByText('Serum', { exact: true })).toBeVisible();
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  offline = false;
  await retry.click();
  await expect(card.getByRole('status')).toContainText('Odłożone na wizytę');
  expect(writes).toBe(2);
});

test('visit picker filters both columns locally by brand and keeps the visit total', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedIn(page, 'upcoming');
  const oil = {
    ...product,
    id: 'oil',
    name: 'Olejek 100 ml',
    brand: 'Botanical',
    available: false,
  };
  let reads = 0;
  await page.route(pickupUrl, (r) => {
    expect(r.request().method()).toBe('GET');
    reads++;
    return r.fulfill({ json: { ...pickup(true), available: [product, oil] } });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await page.getByRole('button', { name: /Strzyżenie, Studio/ }).click();
  await page.getByRole('button', { name: pl.visitProducts.add }).click();
  const picker = page.getByTestId('visit-product-picker');
  const serum = picker.getByRole('button', { name: pl.visitProducts.reserve + ': Serum' });
  const other = picker.getByRole('button', { name: pl.visitProducts.reserve + ': ' + oil.name });
  await expect(serum).toBeEnabled();
  await expect(picker.getByText('1', { exact: true })).toBeVisible();
  await expect(other).toBeDisabled();
  await expect(picker.getByText(pl.visitProducts.unavailable, { exact: true })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Zmniejsz ilość: ' + oil.name })).toHaveCount(0);
  const left = await serum.boundingBox();
  const right = await other.boundingBox();
  expect(left!.y).toBe(right!.y);
  expect(left!.x).toBeLessThan(right!.x);
  await expect(picker.getByText('Botanical · 100 ml')).toHaveJSProperty(
    'textContent',
    'Botanical · 100\u00a0ml',
  );
  await picker.getByLabel('Nazwa lub marka').fill('bOTa');
  await expect(serum).toHaveCount(0);
  await expect(other).toBeVisible();
  await expect(picker.getByText('49 zł, płatność w salonie')).toBeVisible();
  await picker.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(serum).toBeVisible();
  expect(reads).toBe(1);
});

for (const locale of ['pl', 'uk', 'ru', 'en'] as const) {
  test('visit quantities, last piece and lost responses at 130% in ' + locale, async ({ page }) => {
    await signedIn(page, 'upcoming', locale);
    const s = DICTIONARIES[locale].visitProducts;
    const words = visitProductsWords[locale];
    const clay = { ...product, id: 'clay', name: 'Clay' };
    const oil = { ...product, id: 'oil', name: 'Olejek do włosów Bitter Almond 100 ml' };
    let rows: (typeof reservation)[] = [];
    let posts = 0,
      deletes = 0;
    const list = () => ({
      ...pickup(false),
      reservations: rows,
      totalGrosze: 4900 * rows.length,
      available: [
        { ...clay, available: rows.filter((r) => r.productId === clay.id).length < 2 },
        oil,
      ],
    });
    await page.route(pickupUrl, (r) => {
      if (r.request().method() === 'POST') {
        const { productId, quantity } = r.request().postDataJSON();
        expect(quantity).toBe(1);
        rows.push({
          ...reservation,
          id: String(++posts),
          productId,
          name: productId === clay.id ? clay.name : oil.name,
        });
        if (posts === 2) return r.abort('connectionreset');
      }
      return r.fulfill({ json: list() });
    });
    await page.route(pickupUrl + '/*', (r) => {
      expect(r.request().method()).toBe('DELETE');
      rows = rows.filter(
        (row) =>
          !r
            .request()
            .url()
            .endsWith('/' + row.id),
      );
      if (++deletes === 1) return r.abort('connectionreset');
      return r.fulfill({ json: list() });
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await page.getByRole('button', { name: /Strzyżenie, Studio/ }).click();
    const card = page.getByTestId('visit-products');
    const open = card.getByRole('button', { name: s.add });
    await open.click();
    const picker = page.getByTestId('visit-product-picker');
    const plus = picker.getByRole('button', { name: s.reserve + ': Clay' });
    const minus = picker.getByRole('button', { name: cartText[locale].decrease + ': Clay' });
    const count = (n: number) =>
      picker.getByText(fill(words.count, { n: productCount(locale, n) }));
    await enlargeText(picker.getByText('Clay', { exact: true }));
    await expectFits(picker.getByText('Olejek do włosów Bitter Almond', { exact: true }));
    await expectFits(picker.getByText(/^49\s*(zł|PLN)$/).first());
    const initial = await plus.boundingBox();
    await plus.click();
    await expect(count(1)).toBeVisible();
    for (const button of [minus, plus]) {
      const box = (await button.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBe(44);
      expect(box.y).toBe(initial!.y);
    }
    await plus.click();
    await expect(count(2)).toBeVisible();
    await expectFits(picker.getByText('2', { exact: true }));
    await expect(plus).toBeDisabled();
    await expect(minus).toBeEnabled();
    await picker.getByRole('button', { name: s.reserve + ': ' + oil.name }).click();
    await expectFits(count(3));
    await expectFits(picker.getByText(/147/));
    await picker.getByRole('button', { name: words.done }).click();
    await expect(card.getByText('Clay × 2', { exact: true })).toHaveCount(1);
    await expect(card.getByText(/98/)).toBeVisible();
    await open.click();
    await minus.click();
    await expect(count(2)).toBeVisible();
    await expect(plus).toBeEnabled();
    await minus.click();
    await expect(count(1)).toBeVisible();
    await expect(minus).toHaveCount(0);
    expect(rows.map((r) => r.productId)).toEqual(['oil']);
    expect([posts, deletes]).toEqual([3, 2]);

    // Stock changed elsewhere, and the refresh following the conflict fails.
    await page.route(pickupUrl, (r) =>
      r.request().method() === 'GET'
        ? r.abort('connectionreset')
        : r.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } }),
    );
    const oilPlus = picker.getByRole('button', { name: s.reserve + ': ' + oil.name });
    await oilPlus.click();
    await expect(picker.getByRole('alert')).toHaveText(s.unavailable);
    await expect(oilPlus).toBeDisabled();
    await expect(
      picker.getByRole('button', { name: cartText[locale].decrease + ': ' + oil.name }),
    ).toBeEnabled();
  });
}
