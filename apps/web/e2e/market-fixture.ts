import type { Locale } from '../../mobile-client/src/api';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { MarketBasket, MarketHome, MarketProfile } from '../../mobile-client/src/api';

const poland: MarketProfile['countries'][number] = {
  country: 'PL',
  name: 'Polska',
  currency: 'PLN',
  currencyPrecision: 2,
  defaultLanguage: 'pl',
  phonePrefix: '+48',
  localPhonePattern: '^[1-9][0-9]{8}$',
  postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
  addressFields: ['street', 'postalCode', 'city'],
};

export function mockClientMarket(page: Page, token: string) {
  return page.route('**/v1/client/market', (route) => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers().authorization).toBe('Bearer ' + token);
    const json: MarketProfile = { selection: null, countries: [poland] };
    return route.fulfill({ json });
  });
}

/** The countries of the Market as a visitor without an account reads them. */
export function mockMarketCountries(page: Page) {
  return page.route('**/v1/client/market/countries', (route) =>
    route.fulfill({ json: { selection: null, countries: [poland] } }),
  );
}

/** Task A20L: the signed-in client's basket on the server, with nothing in it. */
export function mockEmptyBasket(page: Page) {
  const json: MarketBasket = {
    revision: 0,
    country: 'PL',
    currency: null,
    parts: [],
    unavailable: [],
    totalGrosze: 0,
    calculation: null,
  };
  return page.route('**/v1/client/market/basket', (route) => route.fulfill({ json }));
}

/** The client's basket on the server: what is put into it stays. */
export async function mockStoredBasket(page: Page, offers: NonNullable<MarketHome['buyAgain']>) {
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
    const items = offers
      .filter((p) => inside.has(p.marketOfferId))
      .map((p) => ({
        marketOfferId: p.marketOfferId,
        catalogProductId: p.catalogProductId,
        name: p.name,
        variantLabel: p.variantLabel,
        brand: p.brand,
        photoId: null,
        seller: p.salon.name,
        quantity: 1,
        priceGrosze: p.priceGrosze,
        previousPriceGrosze: null,
        totalGrosze: p.priceGrosze,
      }));
    const totalGrosze = items.reduce((sum, p) => sum + p.totalGrosze, 0);
    const pickup = { at: null, timezone: 'Europe/Warsaw', lapsed: false };
    const salon = { ...offers[0]!.salon, addressLine: 'Prosta 1' };
    return r.fulfill({
      json: {
        revision,
        country: 'PL',
        currency: 'PLN',
        parts: items.length ? [{ salon, pickup, items, subtotalGrosze: totalGrosze }] : [],
        unavailable: [],
        totalGrosze,
        calculation: items.length
          ? { version: String(revision), expiresAt: '', confirmed: false }
          : null,
      } as unknown as MarketBasket,
    });
  });
}

export async function recentMarketSalons(page: Page, ...salons: { slug: string; name: string }[]) {
  await page.addInitScript(
    (list) => localStorage.setItem('beauty.catalog.recent', JSON.stringify(list)),
    salons,
  );
  await publishSalonStock(page, ...salons);
}

/**
 * The Market is one shop for all salons. Where a test mocks only the salons' own lists, answer the
 * shared shop from them, the way the server does for products the salons publish. A test that mocks
 * the shared shop itself is left alone.
 */
export async function publishSalonStock(page: Page, ...salons: { slug: string; name: string }[]) {
  await page.addInitScript((list) => {
    type Row = {
      id: string;
      name: string;
      brand?: string | null;
      category?: string | null;
      photoId?: string | null;
      available?: boolean;
      priceGrosze?: number;
      compareAtPriceGrosze?: number | null;
      lowestPrice30dGrosze?: number;
      catalogProductId?: string | null;
      marketOfferId?: string;
      variantLabel?: string | null;
    };
    type Card = Omit<Row, 'id'> & { id: string; offers: object[]; [extra: string]: unknown };
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const match = /^\/v1\/public\/shop\/products(?:\/([^/]+))?$/.exec(url.pathname);
      if (!match) return send(input, init);
      const answer = await send(input, init);
      const unanswered =
        answer.status === 404 ||
        answer.status === 502 ||
        // A catch-all mock for the other requests is not a shop.
        (answer.ok &&
          !/"(products|offers)":/.test(
            await answer
              .clone()
              .text()
              .catch(() => '"offers":'),
          ));
      if (!unanswered) return answer;
      const cards = new Map<string, Card>();
      for (const salon of list) {
        const path = url.origin + '/v1/public/locations/' + salon.slug + '/products';
        const country = url.searchParams.get('country');
        let shop = await send(path, init);
        if (shop.status === 404 && country) shop = await send(path + '?country=' + country, init);
        if (shop.status === 404) continue;
        if (!shop.ok) return shop;
        const { products, ...terms } = (await shop.json()) as { products: Row[] };
        for (const row of products) {
          const { marketOfferId, variantLabel, compareAtPriceGrosze, catalogProductId } = row;
          const id = catalogProductId || row.id;
          const card = cards.get(id) ?? {
            ...row,
            id,
            name: variantLabel ? row.name.replace(' · ' + variantLabel, '') : row.name,
            category: row.category ?? 'other',
            ean: null,
            fromPriceGrosze: row.priceGrosze,
            offers: [],
          };
          card.offers.push({
            ...terms,
            salon: { city: '', addressLine: '', ...salon },
            productId: row.id,
            priceGrosze: row.priceGrosze,
            available: row.available,
            ...(marketOfferId ? { marketOfferId } : {}),
            ...(compareAtPriceGrosze
              ? { compareAtPriceGrosze, lowestPrice30dGrosze: row.lowestPrice30dGrosze }
              : {}),
            ...(variantLabel ? { variantLabel, variantPhotoId: row.photoId ?? undefined } : {}),
          });
          cards.set(id, card);
        }
      }
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if (match[1]) {
        const card = cards.get(decodeURIComponent(match[1]));
        return card ? json(card) : json({}, 404);
      }
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const category = url.searchParams.get('category');
      const found = [...cards.values()].filter(
        (card) =>
          (!category || card.category === category) &&
          (!q || [card.name, card.brand].some((text) => (text ?? '').toLowerCase().includes(q))),
      );
      return json({ products: found, page: 1, pageSize: 1000, total: found.length });
    };
  }, salons);
}

export const salonStock = (products: object[]) => ({
  currency: 'PLN',
  fulfillment: ['pickup_at_salon'],
  products,
});

/** A card of the platform's catalogue: without one a product cannot be in the shop of all salons. */
export async function catalogCard(
  request: APIRequestContext,
  base: string,
  headers: Record<string, string>,
  name: string,
) {
  const res = await request.post(base + '/shop/catalog', {
    headers,
    data: { name, category: 'hair_care' },
  });
  await expect(res).toBeOK();
  return (await res.json()).id as string;
}

export async function openSalonProductFromMarket(page: Page, salon: string, product: RegExp) {
  await page.getByRole('link', { name: salon, exact: true }).click();
  await page.getByRole('button', { name: product }).click();
}

export async function mockMarketSalon(page: Page, salon: { name: string; slug: string }) {
  const location = '**/v1/public/locations/' + salon.slug;
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({
      json: { items: [], total: 0, page: 1, pageCount: 1, specialtyCounts: {}, languageCounts: {} },
    }),
  );
  await page.route(location + '/reviews*', (route) =>
    route.fulfill({ json: { enabled: false, items: [], stars: [], staff: [], nextBefore: null } }),
  );
  await page.route(location + '/free-today', (route) => route.fulfill({ json: { staffIds: [] } }));
  await page.route(location, (route) =>
    route.fulfill({
      json: {
        ...salon,
        addressLine: 'Polna 2',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2026-12-04', intervals: [] },
        openingHours: [],
        services: [],
        staff: [],
      },
    }),
  );
}

export const cartSlot = { time: '10:15', pickupAt: '2027-01-12T09:15:00.000Z' };
export async function mockCartSchedule(page: Page, slug: string) {
  await page.route('**/v1/public/locations/' + slug + '/shop/pickups', (r) =>
    r.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        days: [{ date: '2027-01-12', slots: [cartSlot] }],
      },
    }),
  );
}
/** The line of the basket with the pickup time, before and after it is chosen. */
export function cartTime(page: Page, locale: Locale = 'pl') {
  const { when, pickup } = basketParts[locale];
  return page.getByRole('dialog').getByRole('button', {
    name: new RegExp('^(' + when.replace('?', '\\?') + '|' + pickup + '), '),
  });
}

export async function chooseCartSlot(page: Page, locale: Locale = 'pl') {
  const sheet = page.getByRole('dialog');
  await cartTime(page, locale).click();
  await sheet.getByRole('button', { name: /12/ }).click();
  await sheet.getByRole('button', { name: cartSlot.time, exact: true }).click();
}
