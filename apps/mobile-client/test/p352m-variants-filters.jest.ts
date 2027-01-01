import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { ShopOffer } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MarketFilters } from '../src/screens/MarketFilters';
import { marketWords } from '../src/screens/marketWords';
import { Sizes } from '../src/screens/market/Variants';
import type { Chip } from '../src/ui';

type Choice = ComponentProps<typeof Chip>;
const chips: Choice[] = [];
jest.mock('../src/ui', () => ({
  colors: {},
  Chip: (props: Choice) => {
    chips.push(props);
    return null;
  },
}));
jest.mock('../src/screens/market/ProductCard', () => ({}));
jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
  TextInput: () => null,
}));
afterEach(() => {
  chips.length = 0;
  jest.restoreAllMocks();
});

const plain: ShopOffer = {
  productId: 'plain',
  available: true,
  currency: 'PLN',
  priceGrosze: 501,
  fulfillment: ['shipping'],
  shippingPriceGrosze: 100,
  salon: { slug: 'west', name: 'West', city: 'Warszawa', addressLine: 'Polna 2' },
};
const large = { ...plain, productId: 'large', variantLabel: ' 100 ml ' };
const soldOut = DICTIONARIES.pl.shop.soldOut;

it('offers the salon name for a product without a variant alongside a labelled size', () => {
  const choose = jest.fn();
  render(h(Sizes, { offers: [large, plain], current: large, choose, soldOut }));
  expect(chips).toMatchObject([
    { label: '100 ml', pressed: true },
    { label: 'West', pressed: false, disabled: false },
  ]);
  chips[1]!.onPress();
  expect(choose.mock.calls).toEqual([['plain']]);
});

it('keeps the current salon for a shared size while the unlabelled offer is selected', () => {
  const other = {
    ...large,
    productId: 'east-large',
    salon: { ...plain.salon, slug: 'east', name: 'East' },
  };
  const choose = jest.fn();
  render(h(Sizes, { offers: [other, plain, large], current: plain, choose, soldOut }));
  expect(chips).toMatchObject([
    { label: '100 ml', pressed: false },
    { label: 'West', pressed: true },
  ]);
  chips[0]!.onPress();
  expect(choose.mock.calls).toEqual([['large']]);
});

it('allows resetting the brand directly from a fruitless search and clears the query', () => {
  const words = marketWords.pl;
  const brands = Array.from({ length: 9 }, (_, i) => 'Brand ' + i);
  const selection = {
    brand: 'Brand 2',
    price: 'low' as const,
    salon: 'west',
    salonName: 'West',
    available: true,
    min: 1,
    max: 501,
    currency: 'PLN',
  };
  const onChange = jest.fn();
  const setOpen = jest.fn();
  const setSearch = jest.fn();
  jest
    .spyOn(React, 'useState')
    .mockReturnValueOnce(['brand', setOpen])
    .mockReturnValueOnce(['missing', setSearch]);
  const html = render(
    h(MarketFilters, {
      locale: 'pl',
      all: 'Wszystkie',
      brands,
      salons: new Map([['west', 'West']]),
      selection,
      onChange,
    }),
  );
  expect(html).toContain(DICTIONARIES.pl.shop.noMatch);
  const choices = chips.filter((c) => c.expanded === undefined);
  expect(choices).toMatchObject([{ a11yLabel: words.brand + ', Wszystkie', pressed: false }]);
  choices[0]!.onPress();
  expect(onChange.mock.calls).toEqual([[{ ...selection, brand: '' }]]);
  expect(setSearch).toHaveBeenCalledWith('');
  expect(setOpen).toHaveBeenCalledWith(null);
});
