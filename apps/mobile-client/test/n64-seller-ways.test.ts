import { afterEach, expect, it, vi } from 'vitest';
import type { ShopOffer } from '../src/api';
import { LOCALES } from '../src/i18n';
import { adjacentWay, sellerWays, sortWays } from '../src/screens/market/sellerWays';
import { sellerWords } from '../src/screens/sellerWords';

afterEach(() => vi.restoreAllMocks());

const offer = (id: string, price: number, next: Partial<ShopOffer> = {}): ShopOffer => ({
  productId: id,
  priceGrosze: price,
  currency: 'PLN',
  available: true,
  fulfillment: ['pickup_at_salon'],
  salon: { slug: id, name: id, city: '', addressLine: '' },
  ...next,
});
const courier = (price: number, free: number | null = null): Partial<ShopOffer> => ({
  fulfillment: ['shipping'],
  shippingPriceGrosze: price,
  freeShippingFromGrosze: free,
});
const keys = (ways: ReturnType<typeof sellerWays>) => ways.map((way) => way.key);

it('puts the sum to pay first: the lowest price loses to its own courier', () => {
  const ways = sellerWays([
    offer('praga', 3690, courier(1499)),
    offer('gestalt', 3995),
    offer('centrum', 4100),
  ]);
  const sorted = sortWays(ways);
  expect(sorted.map((way) => [way.key, way.total])).toEqual([
    ['gestalt', 3995],
    ['centrum', 4100],
    ['praga-courier', 5189],
  ]);
});

it('gives a seller with both ways two lines, and the courier free from its own sum', () => {
  const both: Partial<ShopOffer> = {
    ...courier(1500, 4000),
    fulfillment: ['pickup_at_salon', 'shipping'],
  };
  const ways = (price: number) => sellerWays([offer('a', price, both)]);
  expect(ways(3999).map((way) => way.total)).toEqual([3999, 5499]);
  expect(ways(4000).map((way) => way.total)).toEqual([4000, 4000]);
  // A courier without a price cannot be counted, and is not offered as a sum.
  expect(
    keys(sellerWays([offer('b', 100, { fulfillment: ['pickup_at_salon', 'shipping'] })])),
  ).toEqual(['b']);
});

it('ranks by time or distance, then unknown ones, couriers by the sum and sold out last', () => {
  const ways = sellerWays([
    offer('sold', 10, { available: false }),
    offer('post', 20, courier(0)),
    offer('unknown', 30),
    offer('late', 40),
    offer('soon', 50),
  ]);
  const at: Record<string, number> = { sold: 1, post: 0, late: 9, soon: 2 };
  expect(keys(sortWays(ways, (way) => at[way.offer.productId]))).toEqual([
    'soon',
    'late',
    'post-courier',
    'unknown',
    'sold',
  ]);
});

it('steps over sold out lines with the arrow keys and turns at the end', () => {
  const ways = sellerWays([offer('a', 1), offer('sold', 2, { available: false }), offer('c', 3)]);
  expect(adjacentWay(ways, 'a', 1)?.key).toBe('c');
  expect(adjacentWay(ways, 'c', 1)?.key).toBe('a');
  expect(adjacentWay(ways, 'a', -1)?.key).toBe('c');
  expect(adjacentWay(ways, 'sold', 1)).toBeUndefined();
});

it('says in every language what the price includes and how the sellers are ordered', () => {
  for (const locale of LOCALES) {
    const words = sellerWords[locale];
    expect(words.withCourier).toMatch(/\{price\}.*\{fee\}/);
    for (const text of [words.from, words.visit]) expect(text).toContain('{when}');
    expect(new Set([words.bySum, words.byTime, words.byDistance]).size).toBe(3);
  }
});
