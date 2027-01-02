import { expect, test, type Page, type Route } from '@playwright/test';
import type { MarketBasket } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { cartText, marketText } from '../../mobile-client/src/shop';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const t = DICTIONARIES.ru;
const words = basketParts.ru;
const labels = cartText.ru;
const person = { id: 'client', email: 'client@example.test', locale: 'ru' };
const salons = [
  {
    slug: 'gestalt',
    name: 'GESTALT BARBERSHOP',
    addressLine: 'ul. Łopuszańska 57/U1',
    postalCode: '02-232',
    city: 'Warszawa',
  },
  {
    slug: 'second',
    name: 'Salon 2 (пример)',
    addressLine: 'ul. Przykładowa 12',
    postalCode: '00-001',
    city: 'Warszawa',
  },
];
const today = '2026-12-25T15:30:00.000Z';
const tomorrow = '2026-12-26T11:00:00.000Z';
const offers = [
  { id: 'clay', name: 'London Grooming Clay', brand: null, price: 12000, salon: 0 },
  { id: 'cream', name: 'Krem Po Golenie', brand: "Solomon's", price: 15000, salon: 0 },
  { id: 'oil', name: 'Olejek Przed Golenie', brand: null, price: 13000, salon: 1 },
];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
const refuse = (r: Route, code: string, basket?: MarketBasket) =>
  r.fulfill({ status: 409, json: { error: { code, message: code }, basket } });

function pickupOrder(parts: MarketBasket['parts'], totalGrosze: number) {
  return {
    id: 'order',
    createdAt: today,
    currency: 'PLN',
    totalGrosze,
    toPayGrosze: totalGrosze,
    parts: parts.map((part, i) => ({
      id: 'abcd000' + i,
      status: 'new',
      createdAt: today,
      currency: 'PLN',
      paymentMethod: 'at_salon',
      pickupAt: part.pickup.at,
      pickupTimezone: 'Europe/Warsaw',
      salonName: part.salon.name,
      salonSlug: part.salon.slug,
      salonAddress: part.salon.addressLine + ', ' + part.salon.city,
      totalGrosze: part.subtotalGrosze,
      items: part.items.map((item) => ({ ...item, unitPriceGrosze: item.priceGrosze })),
    })),
  };
}

/** The part of the server the basket needs: revisions, versions, keys and one order per key. */
async function market(
  page: Page,
  scenario?: { locale: 'pl' | 'de'; shops: typeof salons; products: typeof offers },
) {
  const shops = scenario?.shops ?? salons;
  const products = scenario?.products ?? offers;
  const server = {
    items: new Map<string, number>(),
    pickups: new Map<string, string>(),
    prices: new Map(products.map((o) => [o.id, o.price])),
    revision: 0,
    calls: [] as string[],
    keys: [] as string[],
    merges: [] as { mergeId: string; items: { marketOfferId: string; quantity: number }[] }[],
    orders: new Map<string, ReturnType<typeof pickupOrder>>(),
    /** Breaks the connection after the server has done its work. */
    loseNext: '',
    offline: false,
  };
  const basket = (): MarketBasket => {
    const parts = shops.flatMap((salon, i) => {
      const items = products
        .filter((o) => o.salon === i && server.items.has(o.id))
        .map((o) => {
          const quantity = server.items.get(o.id)!;
          const priceGrosze = server.prices.get(o.id)!;
          return {
            marketOfferId: o.id,
            catalogProductId: 'card-' + o.id,
            name: o.name + ' · 100 ml',
            variantLabel: '100 ml',
            brand: o.brand,
            photoId: 'photo-' + o.id,
            seller: salon.name,
            quantity,
            priceGrosze,
            previousPriceGrosze: priceGrosze === o.price ? null : o.price,
            totalGrosze: priceGrosze * quantity,
          };
        });
      const at = server.pickups.get(salon.slug) ?? null;
      return items.length
        ? [
            {
              salon,
              pickup: { at, timezone: 'Europe/Warsaw', lapsed: false },
              items,
              subtotalGrosze: items.reduce((sum, item) => sum + item.totalGrosze, 0),
            },
          ]
        : [];
    });
    const state = JSON.stringify([
      ...server.items,
      ...server.pickups,
      ...[...server.items.keys()].map((id) => server.prices.get(id)),
    ]);
    return {
      revision: server.revision,
      country: 'PL',
      currency: 'PLN',
      parts,
      unavailable: [],
      totalGrosze: parts.reduce((sum, p) => sum + p.subtotalGrosze, 0),
      calculation: parts.length ? { version: state, expiresAt: '', confirmed: false } : null,
    };
  };
  await page.clock.setFixedTime('2026-12-25T10:00:00Z');
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  const countries = [
    { country: 'PL', name: 'Polska', currency: 'PLN', currencyPrecision: 2, defaultLanguage: 'pl' },
  ];
  for (const path of ['', '/countries'])
    await page.route('**/v1/client/market' + path, (r) =>
      r.fulfill({ json: { countries, selection: null } }),
    );
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { ...person, locale: scenario?.locale ?? person.locale } }),
  );
  await page.route('**/v1/client/market/favorites', (r) => r.fulfill({ json: { ids: [] } }));
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: '2026-12-25T10:10:00Z' } }),
  );
  await page.route('**/v1/client/auth/verify', (r) =>
    r.fulfill({ json: { person, token: 'a20l' } }),
  );
  for (const path of ['appointments?scope=*', 'waitlist', 'favorites'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/shop/orders', (r) =>
    r.fulfill({
      json: {
        orders: [...server.orders.values()].flatMap((o) => o.parts),
      },
    }),
  );
  const cards = products.map((o) => ({
    id: 'card-' + o.id,
    name: o.name,
    brand: o.brand,
    category: 'beard',
    photoId: 'photo-' + o.id,
    fromPriceGrosze: o.price,
    offers: [
      {
        salon: shops[o.salon],
        productId: 'local-' + o.id,
        marketOfferId: o.id,
        variantLabel: '100 ml',
        available: true,
        currency: 'PLN',
        priceGrosze: o.price,
        fulfillment: ['pickup_at_salon'],
      },
    ],
  }));
  // N108 starts with one unit per offer. Only active pickups hold stock.
  await page.route('**/v1/public/shop/products?*', (r) => {
    const held = new Set(
      [...server.orders.values()].flatMap((order) =>
        order.parts
          .filter((part) => part.status !== 'cancelled')
          .flatMap((part) => part.items.map((item) => item.marketOfferId)),
      ),
    );
    const visible = scenario
      ? cards.filter((card) => !held.has(card.offers[0]!.marketOfferId))
      : cards;
    return r.fulfill({ json: { products: visible, page: 1, pageSize: 24, total: visible.length } });
  });
  for (const card of cards)
    await page.route('**/v1/public/shop/products/' + card.id + '*', (r) =>
      r.fulfill({ json: card }),
    );
  for (const { slug } of shops)
    await page.route('**/v1/public/locations/' + slug + '/shop/pickups', (r) =>
      r.fulfill({
        json: {
          timezone: 'Europe/Warsaw',
          days: [
            { date: '2026-12-25', slots: [{ time: '16:30', pickupAt: today }] },
            { date: '2026-12-26', slots: [{ time: '12:00', pickupAt: tomorrow }] },
          ],
        },
      }),
    );
  await page.route(/\/v1\/client\/market\/(basket|orders)/, async (r) => {
    if (server.offline) return r.abort();
    const request = r.request();
    const path = decodeURIComponent(new URL(request.url()).pathname.split('/market/')[1]!);
    const body = request.postDataJSON();
    server.calls.push(request.method() + ' ' + path);
    const answer = (json: object, status = 200) => {
      if (server.loseNext !== path) return r.fulfill({ status, json });
      server.loseNext = '';
      return r.abort('connectionreset');
    };
    if (path === 'basket') return answer(basket());
    if (path === 'basket/merge') {
      server.merges.push(body);
      for (const item of body.items)
        if (item.marketOfferId !== 'cream') server.items.set(item.marketOfferId, item.quantity);
      server.revision++;
      const skipped = body.items
        .filter((i: { marketOfferId: string }) => i.marketOfferId === 'cream')
        .map((i: { marketOfferId: string }) => ({
          ...i,
          quantity: undefined,
          reason: 'not_offered',
        }));
      return answer({ basket: basket(), skipped });
    }
    if (path === 'orders') {
      const key = request.headers()['idempotency-key']!;
      server.keys.push(key);
      if (!server.orders.has(key)) {
        if (body.version !== basket().calculation?.version)
          return refuse(r, 'BASKET_CHANGED', basket());
        const { parts, totalGrosze } = basket();
        server.orders.set(key, pickupOrder(parts, totalGrosze));
        server.items.clear();
        server.pickups.clear();
        server.revision++;
      }
      return answer({ order: server.orders.get(key), basket: basket() }, 201);
    }
    if (path === 'basket/confirm')
      return body.version === basket().calculation?.version
        ? answer(basket())
        : refuse(r, 'BASKET_CHANGED', basket());
    if (body.revision !== server.revision) return refuse(r, 'BASKET_CHANGED', basket());
    const id = path.split('/')[2]!;
    if (path.startsWith('basket/pickups/')) server.pickups.set(id, body.pickupAt);
    else if (body.quantity) server.items.set(id, body.quantity);
    else server.items.delete(id);
    server.revision++;
    return answer(basket());
  });
  return server;
}

async function signedIn(page: Page) {
  const server = await market(page);
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'a20l'));
  for (const { id } of offers) server.items.set(id, 1);
  return server;
}
async function openBasket(page: Page, count: number) {
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(page, marketText.ru.cart + ', ' + count).click();
}
const pickupRow = (page: Page, salon: number, shops = salons) =>
  sheet(page)
    .getByRole('button', { name: new RegExp(', ' + shops[salon]!.name.slice(0, 7)) })
    .filter({
      hasText: '›',
    });
async function pick(page: Page, salon: number, day: RegExp, time: string, shops = salons) {
  await pickupRow(page, salon, shops).click();
  await sheet(page).getByRole('button', { name: day }).click();
  await button(page, time).click();
}
async function pickBoth(page: Page) {
  await pick(page, 0, /25/, '16:30');
  await expect(sheet(page).getByText('сегодня, 16:30 ›')).toBeVisible();
  await pick(page, 1, /26/, '12:00');
  await expect(sheet(page).getByText('завтра, 12:00 ›')).toBeVisible();
}
const accepted = (page: Page) => page.getByRole('heading', { name: words.accepted, exact: true });

test('a basket of two salons is ordered with one button', async ({ page }) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  for (const text of ['ul. Łopuszańska 57/U1, Warszawa', "Solomon's · 100 ml", '270 zł', '400 zł'])
    await expect(sheet(page).getByText(text, { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('Всего · 2 салона')).toBeVisible();
  await expect(button(page, words.chooseTime)).toBeDisabled();
  await pickBoth(page);
  // Two quick taps are one order.
  await button(page, words.order).dblclick();
  await expect(accepted(page)).toBeVisible();
  await expect(sheet(page).getByRole('status')).toHaveText(
    'Заберите товары в двух салонах. Оплата при получении.',
  );
  expect(server.keys).toHaveLength(1);
  await button(page, words.orders).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^GESTALT BARBERSHOP,.*16:30.*2 товара.*270/ }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Salon 2.*12:00.*1 товар.*130/ })).toBeVisible();
});

test('quick taps on the counter all count, and zero removes the salon', async ({ page }) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  const more = page.getByRole('button', { name: new RegExp('^' + labels.increase + ': Olejek') });
  await more.click();
  await more.click();
  await expect.poll(() => server.items.get('oil')).toBe(3);
  await expect(sheet(page).getByText('660 zł', { exact: true })).toBeVisible();
  const less = page.getByRole('button', {
    name: new RegExp('^(' + labels.decrease + '|' + marketText.ru.remove + '): Olejek'),
  });
  for (let i = 0; i < 3; i++) await less.click();
  // One salon: its sum is named once, in the bar with the button.
  await expect(sheet(page).getByText(words.atSalon, { exact: true })).toBeVisible();
  await expect(sheet(page).getByText(words.due, { exact: true })).toHaveCount(0);
  await expect(sheet(page).getByText('270 zł', { exact: true })).toHaveCount(1);
  await expect(sheet(page).getByText(salons[1]!.name)).toHaveCount(0);
});

test('a price changed at the last moment is shown and has to be agreed to again', async ({
  page,
}) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  await pickBoth(page);
  server.prices.set('oil', 14000);
  await button(page, words.order).click();
  await expect(sheet(page).getByText(words.changed)).toBeVisible();
  await expect(sheet(page).getByText('Цена изменилась: было 130 zł, стало 140 zł.')).toBeVisible();
  await expect(sheet(page).getByText('410 zł', { exact: true })).toBeVisible();
  expect(server.orders.size).toBe(0);
  await button(page, words.order).click();
  await expect(accepted(page)).toBeVisible();
  expect(server.orders.size).toBe(1);
});

test('an order whose answer was lost is repeated with its key, not ordered twice', async ({
  page,
}) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  await pickBoth(page);
  server.loseNext = 'orders';
  await button(page, words.order).click();
  await expect(sheet(page).getByText(t.error.network)).toBeVisible();
  await sheet(page).getByRole('button', { name: t.retry, exact: true }).click();
  await expect(accepted(page)).toBeVisible();
  expect(server.keys).toEqual([server.keys[0], server.keys[0]]);
  expect(server.orders.size).toBe(1);
});

test('after a restart the app finds the order whose answer was lost', async ({ page }) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  await pickBoth(page);
  server.loseNext = 'orders';
  await button(page, words.order).click();
  await expect(sheet(page).getByText(t.error.network)).toBeVisible();
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await expect.poll(() => server.keys.length).toBe(2);
  expect(server.keys[1]).toBe(server.keys[0]);
  await button(page, marketText.ru.cart).click();
  await expect(accepted(page)).toBeVisible();
});

test('without a connection the basket says so and nothing is lost', async ({ page }) => {
  const server = await signedIn(page);
  await openBasket(page, 3);
  await expect(sheet(page).getByText('400 zł')).toBeVisible();
  server.offline = true;
  const more = page.getByRole('button', { name: new RegExp('^' + labels.increase + ': Olejek') });
  await more.click();
  await expect(sheet(page).getByText(t.error.network)).toBeVisible();
  await expect(sheet(page).getByText('400 zł')).toBeVisible();
  server.offline = false;
  await sheet(page).getByRole('button', { name: t.retry, exact: true }).click();
  await expect(sheet(page).getByText('530 zł')).toBeVisible();
  await expect(sheet(page).getByText(t.error.network)).toHaveCount(0);
});

test('a guest with several salons signs in inside the basket and keeps the products', async ({
  page,
}) => {
  const server = await market(page);
  await page.goto(app.url);
  await openClientTab(page, 'market');
  for (const { name, salon } of offers)
    await button(page, marketText.ru.add + ': ' + name + ', ' + salons[salon]!.name).click();
  await button(page, marketText.ru.cart + ', 3').click();
  await expect(sheet(page).getByText('Всего · 2 салона')).toBeVisible();
  await expect(sheet(page).getByText(words.signIn)).toBeVisible();
  expect(server.calls).toEqual([]);
  await button(page, t.signIn.confirm).click();
  await sheet(page).getByRole('textbox', { name: t.signIn.email }).fill(person.email);
  await button(page, t.signIn.sendCode).click();
  await sheet(page).getByRole('textbox', { name: t.signIn.code }).fill('234567');
  // The products stay on the phone until the server answers.
  server.loseNext = 'basket/merge';
  await button(page, t.signIn.confirm).click();
  await expect(sheet(page).getByText(t.error.network)).toBeVisible();
  await expect(sheet(page).getByText('Olejek Przed Golenie · 100 ml × 1')).toBeVisible();
  await sheet(page).getByRole('button', { name: t.retry, exact: true }).click();
  await expect(
    sheet(page).getByText('Не удалось перенести в корзину: Krem Po Golenie · 100 ml.'),
  ).toBeVisible();
  await expect(sheet(page).getByText('250 zł', { exact: true })).toBeVisible();
  expect(server.merges).toHaveLength(2);
  expect(server.merges[1]).toEqual(server.merges[0]);
  await button(page, labels.close).click();
  await button(page, marketText.ru.cart + ', 2').click();
  await expect(sheet(page).getByText(/Не удалось перенести/)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('beauty.market.merge'))).toBeNull();
});

test('a guest with one salon still orders with a code from an e-mail', async ({ page }) => {
  await market(page);
  await page.goto(app.url);
  await openClientTab(page, 'market');
  await button(page, marketText.ru.add + ': Olejek Przed Golenie, ' + salons[1]!.name).click();
  await button(page, marketText.ru.cart + ', 1').click();
  await pickupRow(page, 1).click();
  await sheet(page).getByRole('button', { name: /26/ }).click();
  await button(page, '12:00').click();
  await expect(sheet(page).getByRole('textbox', { name: t.signIn.email })).toBeVisible();
  await expect(sheet(page).getByText(words.signIn)).toHaveCount(0);
});

test('the catalogue adds to and removes from the basket on the server', async ({ page }) => {
  const server = await signedIn(page);
  server.items.clear();
  await page.goto(app.url);
  await openClientTab(page, 'market');
  const name = ': Olejek Przed Golenie, ' + salons[1]!.name;
  await button(page, marketText.ru.add + name).click();
  await expect(button(page, marketText.ru.cart + ', 1')).toBeVisible();
  // The clock is fixed, and the card ignores a second tap within 350 ms.
  await page.clock.setFixedTime('2026-12-25T10:00:01Z');
  server.offline = true;
  await button(page, marketText.ru.remove + name).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await page.clock.setFixedTime('2026-12-25T10:00:02Z');
  server.offline = false;
  await button(page, marketText.ru.remove + name).click();
  await expect(button(page, marketText.ru.cart)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(server.items.size).toBe(0);
});

for (const scale of [1, 2])
  test('the basket fits 320 px with text at ' + scale * 100 + '%', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signedIn(page);
    await openBasket(page, 3);
    if (scale === 2)
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const fits = async () => {
      const wide = await sheet(page).evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('*')]
          .filter((node) => node.checkVisibility() && node.getBoundingClientRect().width)
          .filter((node) => {
            const box = node.getBoundingClientRect();
            return box.right > 320.5 || box.left < -0.5 || node.scrollWidth > node.clientWidth + 1;
          })
          .filter((node) => getComputedStyle(node).display !== 'inline')
          .map((node) => node.textContent),
      );
      expect(wide).toEqual([]);
      for (const control of await sheet(page).getByRole('button').all()) {
        const box = (await control.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    };
    await expect(sheet(page).getByText('400 zł')).toBeVisible();
    await fits();
    await pickBoth(page);
    await fits();
    await button(page, words.order).click();
    await expect(accepted(page)).toBeVisible();
    await fits();
    await button(page, words.orders).click();
  });

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`N108 ${locale} ${width}px ${colorScheme}`, () => {
        test.use({
          locale: locale === 'pl' ? 'pl-PL' : 'de-DE',
          viewport: { width, height: 844 },
          colorScheme,
          hasTouch: true,
        });
        test('cancelling one pickup releases only that salon’s last unit', async ({ page }) => {
          const shops = ['Aster', 'Bruma'].map((name, i) => ({
            name,
            slug: name.toLowerCase(),
            addressLine: 'Testowa ' + (i + 1),
            city: 'Warszawa',
            postalCode: '00-001',
          }));
          const products = ['Luma', 'Niva'].map((name, salon) => ({
            name,
            id: name.toLowerCase(),
            salon,
            price: 2500 + salon * 500,
            brand: null,
          }));
          const server = await market(page, { locale, shops, products });
          await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n108'));
          const cancellations: string[] = [];
          await page.route('**/v1/client/shop/pickups/*', (r) => {
            expect(r.request().method()).toBe('PATCH');
            expect(r.request().postDataJSON()).toEqual({ status: 'cancelled' });
            const id = r.request().url().split('/').pop()!;
            cancellations.push(id);
            const part = [...server.orders.values()]
              .flatMap((order) => order.parts)
              .find((part) => part.id === id)!;
            part.status = 'cancelled';
            return r.fulfill({ json: part });
          });
          const cart = marketText[locale],
            basket = basketParts[locale],
            order = orderWords[locale];
          const add = (i: number) =>
            button(page, cart.add + ': ' + products[i]!.name + ', ' + shops[i]!.name);
          await page.goto(app.url);
          await openClientTab(page, 'market');
          await add(0).click();
          await add(1).click();
          await button(page, cart.cart + ', 2').click();
          await expect(button(page, basket.chooseTime)).toBeDisabled();
          const checkWidth = async () => {
            const overflow = await sheet(page).evaluate((root) =>
              [...root.querySelectorAll('button')]
                .filter((el) => {
                  const box = el.getBoundingClientRect();
                  return (
                    box.width &&
                    (box.left < -0.5 ||
                      box.right > innerWidth + 0.5 ||
                      el.scrollWidth > el.clientWidth + 1)
                  );
                })
                .map((el) => el.getAttribute('aria-label')),
            );
            expect(overflow).toEqual([]);
          };
          await checkWidth();
          await pick(page, 0, /^[^,]*, 25/, '16:30', shops);
          await expect(button(page, basket.chooseTime)).toBeDisabled();
          await pick(page, 1, /^[^,]*, 26/, '12:00', shops);
          await checkWidth();
          await expect
            .poll(() => Object.fromEntries(server.pickups))
            .toEqual({ aster: today, bruma: tomorrow });
          await button(page, basket.order).click();
          await expect(
            page.getByRole('heading', { name: basket.accepted, exact: true }),
          ).toBeVisible();
          expect(server.keys).toHaveLength(1);
          const [placed] = server.orders.values();
          expect(placed?.parts).toMatchObject([
            {
              salonSlug: 'aster',
              pickupAt: today,
              items: [{ marketOfferId: 'luma', quantity: 1 }],
            },
            {
              salonSlug: 'bruma',
              pickupAt: tomorrow,
              items: [{ marketOfferId: 'niva', quantity: 1 }],
            },
          ]);
          await button(page, basket.orders).click();
          await expect(page.getByRole('button', { name: /^Bruma,.*12:00.*30/ })).toBeVisible();
          await page.getByRole('button', { name: /^Aster,.*16:30.*25/ }).click();
          await button(page, order.cancel).click();
          await button(page, order.confirm).click();
          await expect(
            page.getByText(DICTIONARIES[locale].shipping.cancelled, { exact: true }),
          ).toBeVisible();
          await expect(button(page, order.cancel)).toHaveCount(0);
          expect(cancellations).toEqual([placed!.parts[0]!.id]);
          expect(placed!.parts.map((part) => part.status)).toEqual(['cancelled', 'new']);
          await page.reload();
          await openClientTab(page, 'market');
          await expect(add(0)).toBeVisible();
          await expect(add(1)).toHaveCount(0);
          await add(0).click();
          await button(page, cart.cart + ', 1').click();
          await expect(sheet(page).getByText('Aster', { exact: true })).toBeVisible();
          await expect(sheet(page).getByText('Bruma', { exact: true })).toHaveCount(0);
        });
      });
