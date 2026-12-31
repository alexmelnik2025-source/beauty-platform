import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type CounterProduct, type CatalogProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { CounterProductList } from '../src/screens/CounterProductList';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import { ProductPickerSheet } from '../src/screens/ProductPickerSheet';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean };
  accessibilityLiveRegion?: string;
  placeholder?: string;
  style?: { maxWidth?: string };
  numberOfLines?: number;
  onChangeText?: (s: string) => void;
  label?: string;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  PixelRatio: { getFontScale: () => 2 },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockGroup,
  Modal: MockGroup,
  KeyboardAvoidingView: MockGroup,
  Pressable: MockControl,
  TextInput: MockControl,
  FlatList: MockList,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: MockControl,
  Card: MockGroup,
  Button: MockControl,
  ErrorText: MockControl,
}));
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

jest.mock('../src/screens/SaleProductRow', () => ({
  ProductPhoto: () => null,
  SheetHandle: () => null,
  SaleProductRow: () => null,
}));
function MockList({
  data,
  renderItem,
  ListEmptyComponent,
}: {
  data: VisitSaleProduct[];
  renderItem: (row: { item: VisitSaleProduct }) => ReactNode;
  ListEmptyComponent: ReactNode;
}) {
  return data.length
    ? data.map((item) => createElement(Fragment, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent;
}
const wax = {
  id: 'wax',
  name: 'Wax',
  barcode: 'WAX-1',
  priceGrosze: 2500,
  active: true,
  stockQuantity: 100000,
  reserved: 0,
} as VisitSaleProduct;
const common = { api, salon, t, locale: 'pl' as const };
const counter = { ...wax, available: 2, catalogProductId: null };
const w = counterSaleWords.pl;
const find = (label: string) =>
  [...controls].find(
    (c) => c.accessibilityLabel === label || c.label === label || c.children === label,
  );
const input = () => [...controls].find((c) => c.onChangeText)!;
const search = (text: string) => act(async () => input().onChangeText!(text));
const showCounter = (products: unknown, control?: (p: CounterProduct) => ReactNode) =>
  act(async () =>
    root.render(
      createElement(CounterProductList, {
        ...common,
        products: products as CounterProduct[],
        control,
      }),
    ),
  );
const showPicker = (products: unknown) =>
  act(async () =>
    root.render(
      createElement(ProductPickerSheet, {
        ...common,
        products: products as VisitSaleProduct[],
        busy: false,
        error: '',
        money: String,
        onClose: jest.fn(),
      }),
    ),
  );

it('offers controls only for distinct, identifiable and priced counter products', async () => {
  const control = jest.fn(() => null);
  await showCounter(
    [
      null,
      {},
      { ...counter, id: ' ' },
      { ...counter, id: 'bad', name: ' ' },
      { ...counter, id: 'free', priceGrosze: NaN },
      counter,
      { ...counter, name: 'Duplicate' },
    ],
    control,
  );
  expect(control.mock.calls).toEqual([[counter]]);
  await search('  waX -1 ');
  expect(find('Wax')).toBeDefined();
  await search('duplicate');
  expect(find(w.notFound)?.accessibilityLiveRegion).toBe('polite');
});
it.each([[], [null, {}], null].map((products) => ({ products })))(
  'announces empty lists and disables confirmation (case %#)',
  async ({ products }) => {
    await showPicker(products);
    expect(find(t.products.searchNone)?.accessibilityLiveRegion).toBe('polite');
    expect(find('Gotowe · 0')?.disabled).toBe(true);
    await showCounter(products);
    expect(find(w.noProducts)?.accessibilityLiveRegion).toBe('polite');
    expect(input()).toBeUndefined();
  },
);
it('reveals just one more page on two immediate taps and resets it on search', async () => {
  const products = Array.from({ length: 81 }, (_, i) => ({
    ...counter,
    id: String(i),
    name: 'Wax ' + i,
  }));
  await showCounter(products);
  const more = find(t.navigation.more)!.onPress!;
  await act(async () => {
    more();
    more();
  });
  expect(find('Wax 79')).toBeDefined();
  expect(find('Wax 80')).toBeUndefined();
  await search('  WAX 80 ');
  expect(find('Wax 80')).toBeDefined();
  await search(' ');
  expect(find('Wax 40')).toBeUndefined();
});

it('keeps one checkbox per ID and applies both taps even before rendering again', async () => {
  await showPicker([null, wax, { ...wax, name: 'Duplicate' }]);
  expect(find('Duplicate')).toBeUndefined();
  const press = find('Wax')!.onPress!;
  await act(async () => {
    press();
    press();
  });
  expect(find('Wax')?.accessibilityState?.checked).toBe(false);
  expect(find('Gotowe · 0')?.disabled).toBe(true);
  await act(async () => find('Wax')!.onPress!());
  await search('missing');
  expect(find('Gotowe · 1')?.disabled).toBe(false);
  await search(' waX -1 ');
  expect(find('Wax')?.accessibilityState?.checked).toBe(true);
});
it('does not start another batch when cards arrive after leaving the picker', async () => {
  let finish!: (card: CatalogProduct) => void;
  const pending = new Promise<CatalogProduct>((resolve) => {
    finish = resolve;
  });
  const read = jest.spyOn(api, 'catalogCard').mockReturnValue(pending);
  await showPicker(
    Array.from({ length: 7 }, (_, i) => ({ ...wax, id: String(i), catalogProductId: 'card' + i })),
  );
  expect(read).toHaveBeenCalledTimes(6);
  await act(async () => root.render(null));
  await act(async () => finish({ id: 'card0' } as CatalogProduct));
  expect(read).toHaveBeenCalledTimes(6);
});
it('keeps search instructions outside the single line input at 320px and 200% text', async () => {
  await showPicker([wax]);
  expect(input().accessibilityLabel).toBe(usedProductsWords.pl.search);
  expect(input().placeholder).toBeUndefined();
  expect([...controls].some((c) => c.children === usedProductsWords.pl.search)).toBe(true);
  const name = 'Żel '.repeat(30);
  await showCounter([{ ...counter, name }]);
  expect(input().accessibilityLabel).toBe(w.search);
  expect(input().placeholder).toBeUndefined();
  expect([...controls].some((c) => c.children === w.search)).toBe(true);
  expect(find(name)?.style?.maxWidth).toBe('100%');
  expect(find(name)?.numberOfLines).toBeUndefined();
});

it('I047: marking one product leaves the other 299 price labels alone', async () => {
  const products = Array.from({ length: 300 }, (_, i) => ({
    ...wax,
    id: String(i),
    name: 'Wax ' + i,
    priceGrosze: 2500 + i,
  }));
  const money = jest.fn((price: number) => String(price));
  await act(async () =>
    root.render(
      createElement(ProductPickerSheet, {
        ...common,
        products,
        busy: false,
        error: '',
        money,
        onClose: jest.fn(),
      }),
    ),
  );
  expect(money).toHaveBeenCalledTimes(products.length);
  money.mockClear();
  await act(async () => find('Wax 12')!.onPress!());
  expect(find('Wax 12')?.accessibilityState?.checked).toBe(true);
  expect(find('Wax 13')?.accessibilityState?.checked).toBe(false);
  expect(money.mock.calls.map(([price]) => price)).toEqual([2512]);
});
