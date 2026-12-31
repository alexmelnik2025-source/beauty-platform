import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type CatalogProduct } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import { ProductPickerSheet } from '../src/screens/ProductPickerSheet';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean; checked?: boolean };
  accessibilityLiveRegion?: string;
  role?: string;
  placeholder?: string;
  value?: string;
  onLayout?: (e: { nativeEvent: { layout: { width: number; height: number } } }) => void;
  onChangeText?: (s: string) => void;
  onSubmitEditing?: () => void;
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
const find = (label: string) =>
  [...controls].find(
    (c) => c.label === label || c.accessibilityLabel === label || c.children === label,
  );
const input = () => [...controls].find((c) => c.onChangeText)!;
const words = usedProductsWords.pl;
const done = (n: number) => find(fill(words.done, { n: String(n) }));
const saleLabel = fill(t.products.addSaleFor, { name: wax.name });
const change = async (value: string) => act(async () => input().onChangeText!(value));
const submit = async () => act(async () => input().onSubmitEditing!());
const onSell = jest.fn<(id: string, onSold?: () => void) => void>();
const sale = { added: () => 0, onSell };
beforeEach(() => {
  onSell.mockClear();
});

async function show(products: VisitSaleProduct[], selling = false, busy = false) {
  await act(async () =>
    root.render(
      createElement(ProductPickerSheet, {
        products,
        api,
        salon,
        t,
        locale: 'pl',
        busy,
        error: '',
        money: String,
        onClose: jest.fn(),
        sale: selling ? sale : undefined,
      }),
    ),
  );
}

it('announces empty inventory and keeps confirmation disabled until a product is chosen', async () => {
  const read = jest.spyOn(api, 'catalogCard');
  await show([]);
  expect(find(t.products.searchNone)).toMatchObject({
    role: 'status',
    accessibilityLiveRegion: 'polite',
  });
  expect(done(0)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  expect(read).not.toHaveBeenCalled();
  await show([wax]);
  expect(find(t.products.searchNone)).toBeUndefined();
  await act(async () => find(wax.name)!.onPress!());
  expect(done(1)?.disabled).toBe(false);
});

it('keeps the search label visible at 320px and 200% while a missing code yields no sale', async () => {
  await show([wax], true);
  await act(async () => input().onLayout!({ nativeEvent: { layout: { width: 288, height: 48 } } }));
  expect(input().accessibilityLabel).toBe(words.search);
  expect(input().placeholder).toBeUndefined();
  expect([...controls].some((c) => c.children === words.search)).toBe(true);
  await change('UNKNOWN-2');
  await submit();
  expect(find(t.products.searchNone)?.accessibilityLiveRegion).toBe('polite');
  expect(find(saleLabel)).toBeUndefined();
  expect(find(t.products.outOfStock)).toBeUndefined();
  expect(onSell).not.toHaveBeenCalled();
  await change('');
  expect(find(saleLabel)?.disabled).toBe(false);
  expect(find(t.products.searchNone)).toBeUndefined();
});

it('disables the zero-stock row and allows the same scan after restocking', async () => {
  await show([{ ...wax, stockQuantity: 0 }], true);
  await change(' wax-1 ');
  expect(find(saleLabel)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  await submit();
  expect(find(t.products.outOfStock)).toBeDefined();
  expect(onSell).not.toHaveBeenCalled();
  await show([{ ...wax, stockQuantity: 1 }], true);
  expect(find(t.products.outOfStock)).toBeUndefined();
  expect(find(saleLabel)?.disabled).toBe(false);
  await submit();
  expect(onSell).toHaveBeenCalledWith(wax.id, expect.any(Function));
});

it('ignores repeated Enter while busy and preserves a newer search on late confirmation', async () => {
  const products = [wax];
  await show(products, true);
  await change('WAX-1');
  await submit();
  await show(products, true, true);
  await submit();
  expect(onSell).toHaveBeenCalledTimes(1);
  await change('next');
  await act(async () => onSell.mock.calls[0]![1]!());
  expect(input().value).toBe('next');
  expect(find(t.products.searchNone)).toBeDefined();
});

it('records only one sale when the same picker row is tapped twice before repaint', async () => {
  const empty = { sales: [], totalGrosze: 0 };
  jest.spyOn(api, 'products').mockResolvedValue({
    products: [wax],
    reserved: [],
    sold30Days: [],
  });
  jest.spyOn(api, 'productSales').mockResolvedValue(empty);
  const sell = jest.spyOn(api, 'addProductSale').mockResolvedValue(empty);
  await act(async () =>
    root.render(
      createElement(ProductSalesSection, {
        api,
        salon: { ...salon },
        t,
        locale: 'pl',
        appointmentId: 'visit',
        completed: true,
        canChange: true,
        onTotal: jest.fn(),
      }),
    ),
  );
  await act(async () => find('+ Produkt')!.onPress!());
  const row = find(saleLabel)!;
  expect(row.disabled).toBe(false);
  await act(async () => {
    row.onPress!();
    row.onPress!();
  });
  expect(sell.mock.calls).toEqual([['org', 'loc', 'visit', wax.id]]);
});

it('keeps the selection and re-applies the current search after retrying an incomplete card', async () => {
  const read = jest
    .spyOn(api, 'catalogCard')
    .mockResolvedValueOnce({ brand: 'Barba' } as CatalogProduct)
    .mockResolvedValueOnce({ id: 'card', brand: 'Barba' } as CatalogProduct);
  await show([{ ...wax, catalogProductId: 'card' }]);
  await act(async () => find(wax.name)!.onPress!());
  await change('Barba');
  expect(find(t.products.searchNone)).toBeDefined();
  expect(find(t.error.network)).toBeDefined();
  await act(async () => find(t.day.refresh)!.onPress!());
  expect(read).toHaveBeenCalledTimes(2);
  expect(find(t.error.network)).toBeUndefined();
  expect(input().value).toBe('Barba');
  expect(find(wax.name)?.accessibilityState?.checked).toBe(true);
  expect(done(1)?.disabled).toBe(false);
});
