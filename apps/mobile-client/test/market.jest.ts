import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactElement } from 'react';
import { LOCALES } from '../src/i18n';
import type { ShopProduct } from '../src/api';
import { emptyMarketSelection, filterMarketProducts, marketCategories } from '../src/shop';
import { marketWords, marketSummary } from '../src/screens/marketWords';
import { MarketFilters } from '../src/screens/MarketFilters';

jest.mock('react-native', () => ({ View: 'div' }));
jest.mock('../src/ui', () => ({
  Button: ({ a11yLabel }: { a11yLabel: string }) => a11yLabel,
  Chip: 'button',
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
  expect(html).toContain(words.price);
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
