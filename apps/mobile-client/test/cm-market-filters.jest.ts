import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { ShopOffer, ShopProduct } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { emptyMarketSelection } from '../src/shop';
import { MarketFilters } from '../src/screens/MarketFilters';
import { marketWords } from '../src/screens/marketWords';
import type { Filters } from '../src/screens/market/catalog';
import { ProductCard } from '../src/screens/market/ProductCard';

type Control = {
  accessibilityLabel?: string;
  a11yLabel?: string;
  label?: string;
  onPress?: () => void;
};
const controls = new Map<string, Control>();
function mockControl(props: Control & { children?: ReactNode }) {
  controls.set(props.accessibilityLabel ?? props.a11yLabel ?? '', props);
  return props.children ?? null;
}
jest.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Chip: mockControl,
  Pressable: mockControl,
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => h('span', null, children),
  TextInput: mockControl,
  Image: 'img',
}));
jest.mock('../src/config', () => ({ API_URL: 'https://example.test' }));

afterEach(() => {
  controls.clear();
  jest.restoreAllMocks();
});

const names = (count: number) => Array.from({ length: count }, (_, i) => 'Brand ' + i);
const salons = (count: number) =>
  new Map(names(count).map((_, i) => ['salon-' + i, 'Salon ' + i] as const));

describe.each(LOCALES)('Market filters in %s', (locale) => {
  const words = marketWords[locale];
  const onChange = jest.fn();
  function draw(
    brands: number,
    salonCount: number,
    options: { open?: string; search?: string; selection?: Partial<Filters> } = {},
  ) {
    controls.clear();
    // Server rendering keeps no state between renders: give the open list and its search.
    const state = jest.spyOn(React, 'useState');
    state.mockImplementationOnce(() => [options.open ?? null, jest.fn()]);
    state.mockImplementationOnce(() => [options.search ?? '', jest.fn()]);
    render(
      h(MarketFilters, {
        locale,
        all: 'All',
        brands: names(brands),
        salons: salons(salonCount),
        selection: { ...emptyMarketSelection, ...options.selection },
        onChange,
      }),
    );
    return [...controls.keys()];
  }

  it('offers no choice of one, but keeps a filter that is on', () => {
    expect(draw(1, 1)).toEqual([words.sort]);
    expect(draw(2, 2)).toEqual([words.sort, words.brand, words.salon]);
    for (const name of [words.sort, words.brand, words.salon])
      expect(controls.get(name)?.label).toBe(name + ' ⌄');
    expect(draw(1, 1, { selection: { brand: 'Brand 0' } })).toEqual([
      words.sort,
      words.brand + ', Brand 0',
    ]);
    // A server search can leave no product of the chosen brand and salon.
    const selection = { brand: 'Gone', salon: 'gone', salonName: 'Gone salon' };
    expect(draw(0, 0, { selection })).toEqual([
      words.sort,
      words.brand + ', Gone',
      words.salon + ', Gone salon',
    ]);
  });

  it('sorts from the sort button and can return to the usual order', () => {
    expect(draw(2, 1, { open: 'price' })).toEqual([
      words.sort,
      words.brand,
      ...[words.defaultOrder, words.low, words.high].map((label) => words.sort + ', ' + label),
    ]);
    controls.get(words.sort + ', ' + words.high)!.onPress!();
    expect(onChange).toHaveBeenLastCalledWith({ ...emptyMarketSelection, price: 'high' });
  });

  it('adds a brand search only above eight brands', () => {
    expect(draw(8, 1, { open: 'brand' })).not.toContain(words.findBrand);
    expect(draw(9, 1, { open: 'brand' })).toContain(words.findBrand);
    expect(draw(9, 1, { open: 'brand', search: ' bRaNd 7 ' }).slice(-2)).toEqual([
      words.brand + ', All',
      words.brand + ', Brand 7',
    ]);
  });
});

it('leaves out only the repeated salon name and still tells it to a screen reader', () => {
  const t = DICTIONARIES.pl;
  const offer: ShopOffer = {
    productId: 'serum',
    available: true,
    currency: 'PLN',
    priceGrosze: 2500,
    fulfillment: ['pickup_at_salon'],
    salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
  };
  const at = fill(marketWords.pl.at, { salon: 'Studio' });
  const draw = (offers: ShopOffer[], showSalon?: boolean) => {
    controls.clear();
    const product: ShopProduct = {
      id: 'serum',
      name: 'Serum',
      brand: null,
      category: 'other',
      fromPriceGrosze: 2500,
      photoId: null,
      ean: null,
      description: null,
      offers,
    };
    return render(
      h(ProductCard, {
        product,
        showSalon,
        t,
        locale: 'pl',
        selected: false,
        saved: false,
        onOpen: jest.fn(),
        onToggle: jest.fn(),
        onSave: jest.fn(),
      }),
    );
  };
  expect(draw([offer])).toContain(at);
  expect(draw([offer], false)).not.toContain(at);
  expect([...controls.keys()].some((label) => label.endsWith(at))).toBe(true);
  expect(draw([{ ...offer, available: false }], false)).toContain(t.shop.soldOut);
  const second = { ...offer, productId: 'second', salon: { ...offer.salon, slug: 'second' } };
  expect(draw([offer, second], false)).toContain(fill(t.shop.salons, { n: '2' }));
});
