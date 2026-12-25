import { expect, it, vi } from 'vitest';
import { ClientApi, type ShopOffer } from '../src/api';
import { LOCALES } from '../src/i18n';
import { basketWords } from '../src/locales/basketWords';
import {
  freshStock,
  isSoldOut,
  orderTerms,
  previousPrice,
  readBasketStock,
  updateBasketRows,
  type BasketRow,
} from '../src/screens/market/basketStock';

vi.mock('../src/config', () => ({ WEB_URL: 'https://app.example.com' }));

const store = { get: async () => null, set: async () => {} };
const { signal } = new AbortController();
const countries = { market: 'PL', salon: 'PL' };

function row(id: string, priceGrosze = 2500, more: Partial<BasketRow> = {}, slug = 'one') {
  const offer: ShopOffer = {
    productId: id,
    priceGrosze,
    currency: 'PLN',
    available: true,
    salon: { slug, name: slug, city: 'Warszawa', addressLine: '' },
    fulfillment: ['pickup_at_salon'],
  };
  const item: BasketRow = {
    id,
    name: id,
    brand: null,
    category: 'hair_care',
    photoId: null,
    description: null,
    ean: null,
    channel: 'salon',
    country: 'PL',
    fromPriceGrosze: priceGrosze,
    offers: [offer],
    ...more,
  };
  return item;
}

it('follows a price up, down and back, remembering what the client saw first', () => {
  const basket = new Map([['oil', 3]]);
  let rows = [row('oil')];
  const read = (price: number) =>
    (rows = updateBasketRows(rows, freshStock([row('oil', price, { name: 'New' })]), basket));
  expect(previousPrice(rows[0]!)).toBeUndefined();
  expect(previousPrice(read(3000)[0]!)).toBe(2500);
  expect(rows[0]).toMatchObject({ name: 'New', country: 'PL', offers: [{ priceGrosze: 3000 }] });
  expect(previousPrice(read(1900)[0]!)).toBe(2500);
  expect(previousPrice(read(2500)[0]!)).toBeUndefined();
});

it('announces no old price for a size that was not in the basket', () => {
  const rows = updateBasketRows(
    [row('small'), row('large')],
    freshStock([row('small', 3000), row('large', 4000)]),
    new Map([['small', 1]]),
  );
  expect(rows.map(previousPrice)).toEqual([2500, undefined]);
});

it('never mixes channels or replaces the country of a kept row', () => {
  const rows = [row('oil', 2500, { country: undefined })];
  const basket = new Map([['oil', 1]]);
  expect(updateBasketRows(rows, freshStock([row('oil', 1, { channel: 'market' })]), basket)).toBe(
    rows,
  );
  expect(updateBasketRows(rows, freshStock([row('oil', 3000)]), basket)[0]!.country).toBe(
    undefined,
  );
});

it('compares the courier fee only for a delivery', () => {
  const basket = new Map([['oil', 2]]);
  const before = row('oil');
  Object.assign(before.offers[0]!, { fulfillment: ['shipping'], shippingPriceGrosze: 1500 });
  const after = { ...before, offers: [{ ...before.offers[0]!, shippingPriceGrosze: 2000 }] };
  expect(orderTerms([before], basket, false)).toBe(orderTerms([after], basket, false));
  expect(orderTerms([before], basket, true)).not.toBe(orderTerms([after], basket, true));
});

it('reads each salon and card once, marks withdrawn products and keeps rows it could not read', async () => {
  const calls: string[] = [];
  const api = new ClientApi('', store, async (url) => {
    calls.push(url);
    if (url.includes('/two/')) return Response.json({}, { status: 503 });
    if (url.includes('/shop/products/')) return Response.json({}, { status: 404 });
    return Response.json({
      currency: 'PLN',
      fulfillment: ['pickup_at_salon'],
      products: [{ id: 'a', name: 'A', available: true, priceGrosze: 3000 }],
    });
  });
  const rows = [
    row('a'),
    row('b'),
    row('c', 2500, {}, 'two'),
    row('d', 2500, { channel: 'market', catalogProductId: 'card' }),
  ];
  const basket = new Map(rows.map(({ id }) => [id, 1]));
  const { fresh, failure } = await readBasketStock(api, rows, rows, signal, countries);
  expect(calls).toEqual([
    '/v1/public/locations/one/products?country=PL',
    '/v1/public/locations/two/products?country=PL',
    '/v1/public/shop/products/card?country=PL',
  ]);
  expect(failure).toMatchObject({ status: 503 });
  const next = updateBasketRows(rows, fresh, basket);
  expect(next[0]!.offers[0]!.priceGrosze).toBe(3000);
  expect(next.map(isSoldOut)).toEqual([false, true, false, true]);
  expect(next[2]).toBe(rows[2]);
});

it.each(LOCALES)('has complete basket messages in %s', (locale) => {
  const words = basketWords[locale];
  expect(words.priceChanged).toContain('{before}');
  expect(words.priceChanged).toContain('{now}');
  for (const text of Object.values(words)) expect(text).toBeTruthy();
});
