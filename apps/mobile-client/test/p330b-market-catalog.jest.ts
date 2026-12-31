import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { marketWords } from '../src/screens/marketWords';
import { initialCatalog, MarketCatalog } from '../src/screens/market/MarketCatalog';
import { FilterScreen } from '../src/screens/market/FilterScreen';
import { emptyMarketSelection } from '../src/shop';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  onPress: () => void;
  value?: boolean;
};
const controls = new Map<string, Control>();
function mockControl(props: Control) {
  const name = props.accessibilityLabel ?? props.a11yLabel ?? props.label;
  if (name) controls.set(name, props);
  return props.children ?? null;
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: mockControl,
  ScrollView: mockControl,
  Text: ({ children, role }: { children: ReactNode; role?: string }) =>
    h('span', { role }, children),
  Switch: mockControl,
  TextInput: mockControl,
  ActivityIndicator: mockControl,
  FlatList: ({
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) => h(React.Fragment, null, ListHeaderComponent, ListFooterComponent),
}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
jest.mock('../src/screens/market/ProductCard', () => ({ Heart: mockControl }));
jest.mock('../src/screens/market/PriceRange', () => ({ PriceRange: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: mockControl,
  Chip: mockControl,
  Pressable: mockControl,
  MarketRootMark: () => null,
  Heading: mockControl,
  ErrorText: mockControl,
}));
afterEach(() => {
  controls.clear();
  jest.restoreAllMocks();
});
const t = DICTIONARIES.ru;
const words = marketWords.ru;
const filters = {
  ...emptyMarketSelection,
  brand: 'Oil',
  salon: 'studio',
  available: true,
  price: 'low',
  min: 100,
  currency: 'PLN',
};
const state = {
  ...initialCatalog,
  query: '123',
  filters,
  priceBounds: { min: 0, max: 500, currency: 'PLN' },
  savedOnly: true,
};
function draw(props: Partial<ComponentProps<typeof MarketCatalog>> = {}) {
  controls.clear();
  return renderToStaticMarkup(
    h(MarketCatalog, {
      t,
      locale: 'ru',
      channel: 'market',
      items: [],
      state: initialCatalog,
      saved: [],
      basket: new Map(),
      busy: false,
      failure: null,
      onOpen: jest.fn(),
      onBack: jest.fn(),
      onChange: jest.fn(),
      onSave: jest.fn(),
      onToggle: jest.fn(),
      onCart: jest.fn(),
      onRetry: jest.fn(),
      ...props,
    }),
  );
}

it('keeps individual filters removable without losing the search on an empty server page', () => {
  const onChange = jest.fn();
  expect(draw({ state, onChange })).toContain(t.shop.noMatch);
  expect(controls.has(words.brand + ', Oil')).toBe(true);
  expect(controls.has(words.filters)).toBe(true);
  controls.get(words.available)!.onPress();
  expect(onChange).toHaveBeenCalledWith({ ...state, filters: { ...filters, available: false } });
  const clear = controls.get(t.catalog.clearLanguages)!;
  clear.onPress();
  clear.onPress();
  expect(onChange.mock.calls.slice(1)).toEqual([[initialCatalog], [initialCatalog]]);
});

it('allows clearing a salon without a display name even when its offers disappeared', () => {
  const onChange = jest.fn();
  jest
    .spyOn(React, 'useState')
    .mockImplementationOnce(() => [false, jest.fn()])
    .mockImplementationOnce(() => ['salon', jest.fn()]);
  draw({
    state,
    items: [
      {
        id: 'one',
        name: 'Oil',
        brand: null,
        category: 'other',
        ean: null,
        description: null,
        photoId: null,
        fromPriceGrosze: 0,
        offers: [],
      },
    ],
    onChange,
  });
  expect(controls.has(words.salon + ', studio')).toBe(true);
  controls.get(words.salon + ', ' + t.shop.all)!.onPress();
  expect(onChange).toHaveBeenCalledWith({ ...state, filters: { ...filters, salon: '' } });
});

it('distinguishes empty stock and saved items from unfinished results', () => {
  expect(draw()).toContain(t.shop.empty);
  expect(controls.has(t.catalog.clearLanguages)).toBe(false);
  expect(draw({ state: { ...initialCatalog, savedOnly: true } })).toContain(words.noSaved);
  for (const pending of [
    { busy: true },
    { blocked: true },
    { failure: new Error() },
    { onMore: jest.fn() },
  ]) {
    expect(draw({ state, ...pending })).not.toContain('role="status"');
    expect(controls.has(t.catalog.clearLanguages)).toBe(false);
  }
  expect(controls.has(t.shop.more)).toBe(true);
});

it('clears only the draft until applying even with zero matches', () => {
  const onChange = jest.fn();
  const setDraft = jest.fn();
  jest.spyOn(React, 'useState').mockImplementationOnce(() => [filters, setDraft]);
  renderToStaticMarkup(
    h(FilterScreen, {
      t,
      locale: 'ru',
      selection: filters,
      range: state.priceBounds,
      count: () => 0,
      onBack: jest.fn(),
      onChange,
    }),
  );
  expect(controls.get(words.available)?.value).toBe(true);
  controls.get(t.catalog.clearLanguages)!.onPress();
  expect(setDraft).toHaveBeenCalledWith(emptyMarketSelection);
  expect(onChange).not.toHaveBeenCalled();
  expect(controls.has(words.apply)).toBe(true);
});
