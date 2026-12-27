import {
  adjacentOffer,
  catalogResults,
  groupProducts,
  priceRange,
  type Filters,
} from '../src/screens/market/catalog';
import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactElement } from 'react';
import { LOCALES } from '../src/i18n';
import type { ShopProduct } from '../src/api';
import { emptyMarketSelection, filterMarketProducts, marketCategories } from '../src/shop';
import { marketWords, marketSummary } from '../src/screens/marketWords';
import { MarketFilters } from '../src/screens/MarketFilters';

jest.mock('react-native', () => ({
  View: 'div',
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Button: ({ a11yLabel }: { a11yLabel: string }) => a11yLabel,
  Chip: ({ a11yLabel }: { a11yLabel: string }) => a11yLabel,
  colors: {},
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (node: ReactElement) => string;
}>('react-dom/server');

const serum: ShopProduct = {
  id: 'serum',
  name: 'Serum',
  brand: 'A',
  category: 'skin_care',
  fromPriceGrosze: 2500,
  photoId: null,
  ean: null,
  description: null,
  offers: [
    {
      productId: 'serum',
      fulfillment: ['pickup_at_salon'],
      available: true,
      priceGrosze: 2500,
      currency: 'PLN',
      salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
    },
  ],
};
const oil: ShopProduct = {
  ...serum,
  id: 'oil',
  name: 'Oil',
  category: 'beard',
  brand: 'B',
  fromPriceGrosze: 1000,
};
const products = [serum, oil];

it('combines category, brand, salon and search and restores the catalog on reset', () => {
  const active = { ...emptyMarketSelection, brand: 'A', salon: 'studio' };
  expect(marketCategories([serum, oil, serum])).toEqual(['beard', 'skin_care']);
  expect(filterMarketProducts(products, active, 'skin_care', 'stud', 'pl')).toEqual([serum]);
  expect(filterMarketProducts(products, active, 'beard', '', 'pl')).toEqual([]);
  expect(filterMarketProducts(products, { ...active, salon: 'other' }, null, '', 'pl')).toEqual([]);
  expect(filterMarketProducts(products, emptyMarketSelection, null, '', 'pl')).toEqual(products);
});

it('sorts by price in both directions without changing the catalog order', () => {
  for (const [price, expected] of [
    ['low', [oil, serum]],
    ['high', [serum, oil]],
  ] as const) {
    expect(
      filterMarketProducts(products, { ...emptyMarketSelection, price }, null, '', 'en'),
    ).toEqual(expected);
  }
  expect(products).toEqual([serum, oil]);
});

it.each(LOCALES)('has all Market strings and interpolation fields in %s', (locale) => {
  const words = marketWords[locale];
  expect(Object.keys(words).sort()).toEqual(Object.keys(marketWords.pl).sort());
  for (const value of Object.values(words)) expect(value.trim()).not.toBe('');
  expect(words.reserve).toContain('{when}');
  expect(words.at).toContain('{salon}');
  const html = renderToStaticMarkup(
    createElement(MarketFilters, {
      locale,
      all: 'All',
      brands: ['A'],
      salons: new Map(),
      selection: { ...emptyMarketSelection, brand: 'A' },
      onChange: jest.fn(),
    }),
  );
  expect(html).toContain(words.brand + ', A');
  expect(html).toContain(words.sort);
  expect(html).not.toContain(words.price);
  expect(html).not.toContain(words.salon);
});

it('uses the Polish and Russian count forms including teens', () => {
  expect([1, 2, 12, 22].map((n) => marketSummary('ru', n).split(' · ')[0])).toEqual([
    '1 товар',
    '2 товара',
    '12 товаров',
    '22 товара',
  ]);
  expect([1, 2, 12, 22].map((n) => marketSummary('pl', n).split(' · ')[0])).toEqual([
    '1 produkt',
    '2 produkty',
    '12 produktów',
    '22 produkty',
  ]);
});

it('groups only linked cards, with the cheapest available offer first and a separate id for each salon', () => {
  const stock = [
    offerAt('center', 1000, false),
    offerAt('west', 7900),
    offerAt('east', 7200),
    serum,
    { ...serum, id: 'private', catalogProductId: null },
  ];
  const cards = groupProducts(stock);
  expect(cards).toHaveLength(3);
  expect(cards[0]?.fromPriceGrosze).toBe(7200);
  expect(cards[0]?.offers.map((o) => o.productId)).toEqual(['east', 'west', 'center']);
  expect(stock[0]?.offers[0]?.productId).toBe('center');
  expect(priceRange(stock)).toEqual({ min: 1000, max: 7900, currency: 'PLN' });
  expect(priceRange([serum, offerAt('other', 3000, true, 'EUR')])).toBeUndefined();
});

function offerAt(slug: string, priceGrosze: number, available = true, currency = 'PLN') {
  const first = serum.offers[0]!;
  return {
    ...serum,
    id: slug,
    catalogProductId: 'shared',
    fromPriceGrosze: priceGrosze,
    offers: [
      {
        ...first,
        salon: { ...first.salon, slug, name: slug },
        productId: slug,
        available,
        priceGrosze,
        currency,
      },
    ],
  };
}

it('matches search, stock, price and salon against the same offer and counts distinct products', () => {
  const rows = [offerAt('north', 7000, false), offerAt('south', 8200), offerAt('east', 8000)];
  const results = (filters: Partial<Filters>, query = '') =>
    catalogResults(rows, { ...emptyMarketSelection, ...filters }, 'skin_care', query, 'pl');
  expect(results({ available: true, max: 7500 })).toEqual([]);
  expect(results({ salon: 'south', max: 8100 })).toEqual([]);
  expect(results({ available: true, min: 8000, max: 8200 })).toHaveLength(1);
  expect(results({ available: true }, 'SOUTH')[0]?.offers.map((o) => o.productId)).toEqual([
    'south',
  ]);
  expect(results({ salon: 'north' })[0]?.offers[0]?.available).toBe(false);
});

it('moves between available salons in display order and wraps in both directions', () => {
  const first = serum.offers[0]!;
  const second = { ...first, productId: 'second' };
  const last = { ...first, productId: 'last' };
  const sold = { ...first, productId: 'sold', available: false };
  const offers = [last, sold, first, second];
  expect(adjacentOffer(offers, last.productId, 1)).toBe(first);
  expect(adjacentOffer(offers, first.productId, -1)).toBe(last);
  expect(adjacentOffer(offers, second.productId, 1)).toBe(last);
  expect(adjacentOffer(offers, last.productId, -1)).toBe(second);
  expect(adjacentOffer([sold], sold.productId, 1)).toBeUndefined();
});

it('filters individual offers within a row before grouping and pricing', () => {
  const offers = [...offerAt('north', 1000, false).offers, ...offerAt('south', 3000).offers];
  const rows = [{ ...serum, offers }];
  const results = (filters: Partial<Filters>, query = '') =>
    catalogResults(rows, { ...emptyMarketSelection, ...filters }, null, query, 'pl');
  expect(results({ salon: 'north', available: true })).toEqual([]);
  expect(results({ salon: 'south', max: 2999 })).toEqual([]);
  expect(results({ min: 3000 }, ' SOUTH ')[0]?.offers).toEqual([offers[1]]);
  expect(results({ max: 1000 })[0]?.fromPriceGrosze).toBe(1000);
  expect(offers).toHaveLength(2);
});
