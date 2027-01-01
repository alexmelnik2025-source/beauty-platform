import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { ApiError, BusinessApi, type CounterProduct } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import type { VisitSaleProduct } from '../src/stock';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { CounterSaleScreen } from '../src/screens/CounterSaleScreen';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { visitMoney } from '../src/checkout';

type Control = {
  testID?: string;
  style?: StyleProp<ViewStyle>;
  action?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean; checked?: boolean };
  accessibilityLiveRegion?: string;
  onChangeText?: (s: string) => void;
  onSubmitEditing?: () => void;
  label?: string;
  a11yLabel?: string;
  numberOfLines?: number;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
}
function MockControl(props: Control) {
  useControl(props);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  PixelRatio: { getFontScale: () => 2 },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockView,
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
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
  Button: MockControl,
  Heading: MockControl,
  Card: MockGroup,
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
  name: 'Odżywka do włosów '.repeat(8) + 'Argan',
  barcode: 'WAX-1',
  priceGrosze: 2500,
  active: true,
  stockQuantity: 1,
  reserved: 0,
} as VisitSaleProduct;
const find = (label: string) =>
  [...controls].find(
    (c) => c.label === label || c.accessibilityLabel === label || c.children === label,
  );
const input = () => [...controls].find((c) => c.onChangeText)!;

function MockView(props: Control) {
  useControl(props);
  return props.children;
}
function MockLayout({ children, action }: Control) {
  return createElement(Fragment, null, children, action);
}
jest.mock('../src/screens/VisitActionLayout', () => ({ VisitActionLayout: MockLayout }));

const search = (value: string) => act(async () => input().onChangeText!(value));
const press = (label: string) => act(async () => find(label)!.onPress!());
const add = saleProductsWords.pl.add;
const visit = (onTotal: (amount: number) => void) =>
  act(async () =>
    root.render(
      createElement(ProductSalesSection, {
        api,
        t,
        salon: { ...salon },
        locale: 'pl',
        appointmentId: 'visit',
        completed: true,
        canChange: true,
        onTotal,
      }),
    ),
  );
const empty = { sales: [], totalGrosze: 0 };
const catalogue = { products: [wax], reserved: [], sold30Days: [] };

it('reports zero without offering a sale when both the visit and the catalogue are empty', async () => {
  jest.spyOn(api, 'products').mockResolvedValue({ ...catalogue, products: [] });
  jest.spyOn(api, 'productSales').mockResolvedValue(empty);
  const total = jest.fn();
  await visit(total);
  expect(total).toHaveBeenCalledWith(0);
  expect([...controls].some((c) => c.testID === 'visit-products')).toBe(false);
  expect(find(add)).toBeUndefined();
});

it('keeps a past sale identifiable and removable after the catalogue empties at 320px', async () => {
  jest.spyOn(api, 'products').mockResolvedValue({ ...catalogue, products: [] });
  jest.spyOn(api, 'productSales').mockResolvedValue({
    sales: [
      {
        id: 'sold',
        productId: null,
        name: wax.name,
        quantity: 2,
        unitPriceGrosze: 2500,
        totalGrosze: 5000,
        saleStaffId: null,
        saleStaffName: null,
      },
    ],
    totalGrosze: 5000,
  });
  const remove = jest.spyOn(api, 'removeProductSale').mockResolvedValue(empty);
  const total = jest.fn();
  await visit(total);
  const name = find(wax.name + ' × 2');
  expect(StyleSheet.flatten(name?.style)).toMatchObject({ flexShrink: 1, minWidth: 0 });
  expect(name?.numberOfLines).toBeUndefined();
  expect(find(add)).toBeUndefined();
  const label = fill(t.products.removeSaleFor, { name: wax.name });
  const button = [...controls].find((c) => c.a11yLabel === label);
  await act(async () => button!.onPress!());
  expect(remove.mock.calls).toEqual([['org', 'loc', 'visit', 'sold']]);
  expect(total.mock.calls).toEqual([[5000], [0]]);
  expect([...controls].some((c) => c.testID === 'visit-products')).toBe(false);
});

it('refreshes the last piece lost to another buyer and blocks another scan without changing the visit total', async () => {
  const read = jest
    .spyOn(api, 'products')
    .mockResolvedValueOnce(catalogue)
    .mockResolvedValue({ ...catalogue, products: [{ ...wax, stockQuantity: 0 }] });
  jest.spyOn(api, 'productSales').mockResolvedValue(empty);
  const sell = jest
    .spyOn(api, 'addProductSale')
    .mockRejectedValue(new ApiError(409, 'Conflict', 'OUT_OF_STOCK'));
  const total = jest.fn();
  await visit(total);
  await press(add);
  const label = fill(t.products.addSaleFor, { name: wax.name });
  expect(find(label)?.disabled).toBe(false);
  await press(label);
  expect(read).toHaveBeenCalledTimes(2);
  expect(find(t.products.outOfStock)).toBeDefined();
  expect(find(label)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  await search(wax.barcode!);
  await act(async () => input().onSubmitEditing!());
  expect(sell.mock.calls).toEqual([['org', 'loc', 'visit', wax.id]]);
  expect(total.mock.calls).toEqual([[0]]);
});

const w = counterSaleWords.pl;
const counter = (products: CounterProduct[]) => {
  jest.spyOn(api, 'counterProducts').mockResolvedValue(products);
  return act(async () =>
    root.render(
      createElement(CounterSaleScreen, {
        api,
        t,
        salon,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        mayFindClients: false,
        onBack: jest.fn(),
      }),
    ),
  );
};
it('announces an empty counter catalogue without search or quantity buttons', async () => {
  await counter([]);
  expect(find(w.noProducts)?.accessibilityLiveRegion).toBe('polite');
  expect(input()).toBeUndefined();
  expect([...controls].some((c) => c.testID === 'counter-product')).toBe(false);
});

it('keeps the last piece in the cart through a search miss and restores the correct controls at 320px', async () => {
  const oil = {
    id: 'oil',
    name: wax.name,
    available: 1,
    priceGrosze: 1234,
    barcode: 'OIL-1',
    catalogProductId: null,
  };
  const mask = { ...oil, id: 'mask', barcode: 'MASK-1', name: oil.name + ' Plus', available: 0 };
  await counter([oil, mask]);
  const more = fill(w.more, { name: oil.name });
  const soldOut = fill(w.more, { name: mask.name });
  expect(find(soldOut)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  expect(find(more)?.disabled).toBe(false);
  const rows = [...controls].filter((c) => c.testID === 'counter-product');
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(StyleSheet.flatten(row.style)?.flexWrap).toBe('wrap');
  const tap = find(more)!.onPress!;
  await act(async () => {
    tap();
    tap();
  });
  const next = fill(w.next, {
    n: '1',
    amount: visitMoney(oil.priceGrosze, salon.currency, 'pl', true),
  });
  await search('missing');
  expect(find(w.notFound)?.accessibilityLiveRegion).toBe('polite');
  expect(find(more)).toBeUndefined();
  expect(find(next)).toBeDefined();
  await search(oil.barcode);
  expect(find(w.notFound)).toBeUndefined();
  expect(find(soldOut)).toBeUndefined();
  expect(find(more)?.disabled).toBe(true);
  await press(fill(w.less, { name: oil.name }));
  expect(find(next)).toBeUndefined();
  expect(find(more)?.disabled).toBe(false);
});
