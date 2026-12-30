import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type CatalogProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import { ProductPickerSheet } from '../src/screens/ProductPickerSheet';
import { PurchaseVat, purchaseLabel } from '../src/screens/ProductPurchase';
import { formWords } from '../src/screens/productFormWords';
import { parseDelivery, type VisitSaleProduct } from '../src/stock';

type Control = {
  accessibilityLabel?: string;
  accessibilityHint?: string;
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

jest.mock('../src/screens/SaleProductRow', () => ({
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
const find = (label: string) =>
  [...controls].find(
    (c) => c.label === label || c.accessibilityLabel === label || c.children === label,
  );
const input = () => [...controls].find((c) => c.onChangeText)!;
async function show(products: VisitSaleProduct[]) {
  await act(async () =>
    root.render(
      createElement(ProductPickerSheet, {
        products,
        api,
        salon,
        t,
        locale: 'pl',
        busy: false,
        error: '',
        money: String,
        onClose: jest.fn(),
      }),
    ),
  );
}
it('keeps only identifiable products with a price and restores them on blank search', async () => {
  await show([
    wax,
    { ...wax, id: ' ', name: 'Soap' },
    { ...wax, id: 'oil', name: '  ' },
    { ...wax, id: 'gel', name: 'Gel', priceGrosze: NaN },
  ]);
  expect([...controls].filter((c) => c.accessibilityHint).map((c) => c.accessibilityLabel)).toEqual(
    ['Wax'],
  );
  await act(async () => input().onChangeText!('missing'));
  expect(find(t.products.searchNone)).toBeDefined();
  await act(async () => input().onChangeText!('   '));
  expect(find('Wax')?.accessibilityHint).toContain('100000');
});
it('does not submit a selected product removed by a catalogue refresh', async () => {
  await show([wax]);
  await act(async () => find('Wax')!.onPress!());
  expect(find('Gotowe · 1')?.disabled).toBe(false);
  await act(async () => input().onChangeText!('missing'));
  expect(find('Gotowe · 1')?.disabled).toBe(false);
  await show([]);
  expect(find('Gotowe · 0')?.disabled).toBe(true);
});
it.each([null, {}, { id: 'other' }, { id: 'c', brand: {} }, { id: 'c', photoId: 42 }])(
  'offers retry for a malformed catalogue card and searches the recovered brand (case %#)',
  async (card) => {
    const read = jest
      .spyOn(api, 'catalogCard')
      .mockResolvedValueOnce(card as unknown as CatalogProduct)
      .mockResolvedValue({ id: 'c', brand: 'Barba' } as CatalogProduct);
    await show([{ ...wax, catalogProductId: 'c' }]);
    expect(find(t.error.network)).toBeDefined();
    await act(async () => find(t.day.refresh)!.onPress!());
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => input().onChangeText!('Barba'));
    expect(find('Wax')).toBeDefined();
  },
);
it('blocks zero stock and sends one sale for two immediate scanner submissions', async () => {
  const empty = { sales: [], totalGrosze: 0 };
  jest.spyOn(api, 'products').mockResolvedValue({
    products: [wax, { ...wax, id: 'oil', name: 'Oil', barcode: 'OIL-1', stockQuantity: 0 }],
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
  await act(async () => input().onChangeText!('OIL-1'));
  await act(async () => input().onSubmitEditing!());
  expect(find(t.products.outOfStock)).toBeDefined();
  expect(sell).not.toHaveBeenCalled();
  await act(async () => input().onChangeText!('WAX-1'));
  await act(async () => {
    input().onSubmitEditing!();
    input().onSubmitEditing!();
  });
  expect(sell.mock.calls).toEqual([['org', 'loc', 'visit', 'wax']]);
});
it('accepts deliveries through the upper bound without truncating oversized quantities', () => {
  expect(['', '0', '1', '100000', '100001', '99999999999999999999'].map(parseDelivery)).toEqual([
    null,
    undefined,
    1,
    100000,
    undefined,
    undefined,
  ]);
});
it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'shows purchase net only for valid costs and rates (%s)',
  async (locale) => {
    const money = jest.fn(String);
    const render = async (cost: string, vat: number | null) =>
      act(async () =>
        root.render(
          createElement(PurchaseVat, {
            locale,
            vat,
            cost,
            hasVat: true,
            money,
            onChange: jest.fn(),
          }),
        ),
      );
    expect(purchaseLabel(locale, null, true)).toBe(formWords[locale].cost);
    await render('123', null);
    expect(find(formWords[locale].costHasVat)).toBeUndefined();
    await render('100000.01', 23);
    expect(find(formWords[locale].costHasVat)).toBeDefined();
    expect(money).not.toHaveBeenCalled();
    await render('0', 23);
    expect(money).toHaveBeenLastCalledWith(0);
    await render('100000', 25);
    expect(money).toHaveBeenLastCalledWith(8000000);
  },
);
