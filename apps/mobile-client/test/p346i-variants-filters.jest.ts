import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { ShopOffer } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { emptyMarketSelection, marketPrice } from '../src/shop';
import { marketWords, productCount } from '../src/screens/marketWords';
import type { Filters } from '../src/screens/market/catalog';
import { FilterScreen } from '../src/screens/market/FilterScreen';
import { Sizes } from '../src/screens/market/Variants';

type Control = { label: string; disabled?: boolean; onPress: () => void };
const controls: Control[] = [];
function mockControl(props: Control) {
  controls.push(props);
  return props.label;
}

jest.mock('../src/screens/market/ProductCard', () => ({}));
jest.mock('../src/clientMarket', () => ({ useMarketPrice: () => marketPrice }));
jest.mock('../src/ui', () => ({
  colors: {},
  Heading: 'h1',
  Button: mockControl,
  Chip: mockControl,
}));
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'ios' },
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: children,
    View: children,
    Text: children,
    Switch: () => null,
  };
});

afterEach(() => {
  controls.length = 0;
  jest.restoreAllMocks();
});

const t = DICTIONARIES.pl;
const words = marketWords.pl;
const soldOut = t.shop.soldOut;
const offer: ShopOffer = {
  productId: 'first',
  variantLabel: '50 ml',
  available: false,
  currency: 'PLN',
  priceGrosze: 2500,
  fulfillment: ['shipping'],
  shippingPriceGrosze: 1200,
  salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
};
const other = {
  ...offer,
  productId: 'second',
  salon: { ...offer.salon, name: 'Barber', slug: 'barber' },
};

it('hides the size picker for empty stock lists and sellers without variant labels', () => {
  const unlabeled = [offer, other].map((o) => ({ ...o, variantLabel: undefined, available: true }));
  for (const offers of [[], unlabeled]) {
    expect(render(h(Sizes, { offers, soldOut, choose: jest.fn() }))).toBe('');
  }
  expect(controls).toHaveLength(0);
});

it('shows only one disabled size when neither seller has stock', () => {
  render(h(Sizes, { offers: [offer, other], soldOut, choose: jest.fn() }));
  expect(controls).toHaveLength(1);
  expect(controls[0]).toMatchObject({ label: '50 ml · ' + soldOut, disabled: true });
});

it.each([true, false])(
  'selects the in-stock seller for a shared size (sold out first: %s)',
  (soldOutFirst) => {
    const available = { ...other, available: true };
    const offers = soldOutFirst ? [offer, available] : [available, offer];
    const choose = jest.fn();
    render(h(Sizes, { offers, soldOut, choose }));
    expect(controls).toHaveLength(1);
    expect(controls[0]).toMatchObject({ label: '50 ml', disabled: false });
    controls[0]!.onPress();
    expect(choose).toHaveBeenCalledWith(available.productId);
  },
);

const range = { min: 1000, max: 5000, currency: 'PLN' };
const selection = {
  ...emptyMarketSelection,
  brand: 'A',
  salon: 'studio',
  available: true,
  min: 2000,
  max: 3000,
  currency: 'PLN',
};

function press(label: string) {
  const button = controls.find((c) => c.label === label);
  expect(button).toBeDefined();
  expect(button!.disabled).toBeFalsy();
  button!.onPress();
}

it('restores both slider limits after clearing a zero-match draft and applies the unfiltered count', () => {
  const onChange = jest.fn();
  const count = jest.fn((filters: Filters) => (filters.min == null && filters.max == null ? 3 : 0));
  let draft: Filters = selection;
  function draw() {
    controls.length = 0;
    // Keep the screen draft across server renders while the slider uses its own hooks.
    jest.spyOn(React, 'useState').mockImplementationOnce(() => [
      draft,
      (next: unknown) => {
        draft = next as Filters;
      },
    ]);
    return render(
      h(FilterScreen, { locale: 'pl', t, selection, range, count, onChange, onBack: jest.fn() }),
    );
  }
  const initial = draw();
  expect(initial).toContain(words.apply);
  expect(initial).toContain(marketPrice(selection.min, 'PLN', 'pl'));
  expect(initial).toContain(marketPrice(selection.max, 'PLN', 'pl'));
  press(t.catalog.clearLanguages);
  const cleared = draw();
  expect(cleared).toContain(marketPrice(range.min, 'PLN', 'pl'));
  expect(cleared).toContain(marketPrice(range.max, 'PLN', 'pl'));
  expect(count).toHaveBeenLastCalledWith(emptyMarketSelection);
  expect(onChange).not.toHaveBeenCalled();
  press(fill(words.show, { count: productCount('pl', 3) }));
  expect(onChange).toHaveBeenCalledWith(emptyMarketSelection);
});

it('counts and applies zero matches without stale prices after a currency change', () => {
  const count = jest.fn(() => 0);
  const onChange = jest.fn();
  render(
    h(FilterScreen, {
      locale: 'pl',
      t,
      selection,
      range: { ...range, currency: 'EUR' },
      count,
      onChange,
      onBack: jest.fn(),
    }),
  );
  const expected = { ...selection, currency: undefined, min: undefined, max: undefined };
  expect(count).toHaveBeenCalledWith(expected);
  press(words.apply);
  expect(onChange).toHaveBeenCalledWith(expected);
});
