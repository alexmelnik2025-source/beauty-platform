import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  isValidElement,
  createElement as h,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { Dimensions, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { BusinessApi, type VisitProductSales } from '../src/api';
import { checkoutAmounts } from '../src/checkout';
import type { Cart, CartLine } from '../src/counterSale';
import { DICTIONARIES, fill } from '../src/i18n';
import { BillSales } from '../src/screens/BillSales';
import { SaleSheet } from '../src/screens/SaleSheet';
import { SaleProductRow } from '../src/screens/SaleProductRow';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  role?: string;
  testID?: string;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityLiveRegion?: string;
  accessibilityState?: { disabled?: boolean; expanded?: boolean };
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onSubmitEditing?: () => void;
  source?: { uri: string };
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
function MockList({
  data,
  renderItem,
  ListEmptyComponent,
}: {
  data: VisitSaleProduct[];
  renderItem: (info: { item: VisitSaleProduct }) => ReactNode;
  ListEmptyComponent: ReactNode;
}) {
  return data.length
    ? data.map((item) => h(MockControl, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: MockList,
  Modal: MockControl,
  KeyboardAvoidingView: MockControl,
  Pressable: MockControl,
  View: MockControl,
  Text: MockControl,
  TextInput: MockControl,
  Image: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
}));
jest.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const render = (node: ReactNode) => act(async () => root.render(node));
function one(props: Partial<Control>) {
  const matches = [...mounted].filter((control) =>
    Object.entries(props).every(([key, value]) => control[key as keyof Control] === value),
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const labelled = (accessibilityLabel: string) => one({ accessibilityLabel });
const t = DICTIONARIES.pl;
const words = saleProductsWords.pl;
const api = new BusinessApi('https://example.test', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
const common = { api, salon, t, locale: 'pl' } as const;
const oil: VisitSaleProduct = {
  id: 'oil',
  name: 'Olejek 30 ml',
  priceGrosze: 1001,
  stockQuantity: 3.75,
  reserved: 1,
  active: true,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: 'OIL-30',
  catalogProductId: null,
  inSalonShop: false,
  inMarketplace: false,
};
const more = fill(counterSaleWords.pl.more, { name: oil.name });
const less = fill(counterSaleWords.pl.less, { name: oil.name });
const search = usedProductsWords.pl.search;
function sheet(products: VisitSaleProduct[], initial: Cart = {}) {
  const onAdd = jest.fn<(lines: CartLine[]) => void>();
  const onClose = jest.fn();
  function Picker({ busy, error }: { busy: boolean; error: string }) {
    const [cart, onCart] = useState(initial);
    return h(SaleSheet, { ...common, products, cart, onCart, busy, error, onAdd, onClose });
  }
  return { show: (busy = false, error = '') => render(h(Picker, { busy, error })), onAdd, onClose };
}

it('announces an empty list and drops a stale choice when the only record is incomplete', async () => {
  for (const products of [[], [{ ...oil, name: ' ' }]]) {
    await sheet(products, { oil: 1 }).show();
    expect(one({ role: 'status' })).toMatchObject({
      children: t.products.searchNone,
      accessibilityLiveRegion: 'polite',
    });
    expect(one({ label: words.addNone }).disabled).toBe(true);
    expect([...mounted].some((c) => c.testID === 'sale-product')).toBe(false);
  }
});

it('limits two rapid taps to the last free piece and removes it at zero', async () => {
  await sheet([{ ...oil, stockQuantity: 2 }], { oil: 0 }).show();
  one({ children: search });
  expect(StyleSheet.flatten(one({ testID: 'sale-product' }).style)?.flexWrap).toBe('wrap');
  const plus = labelled(more);
  expect(plus.disabled).toBe(false);
  await act(async () => {
    plus.onPress!();
    plus.onPress!();
  });
  expect(labelled(more)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
  expect(labelled(oil.name + ': 1').accessibilityLiveRegion).toBe('polite');
  await act(async () => labelled(less).onPress!());
  expect(one({ label: words.addNone }).disabled).toBe(true);
  expect(labelled(more).disabled).toBe(false);
  expect([...mounted].some((c) => c.accessibilityLabel === less)).toBe(false);
});

it('caps stale quantities, skips zero and keeps the product total separate from service discounts', async () => {
  const sample = {
    ...oil,
    id: 'sample',
    name: 'Mini',
    priceGrosze: 1,
    barcode: null,
    stockQuantity: null,
  };
  const picker = sheet([oil, sample, { ...oil, id: 'zero', name: 'Zero', barcode: null }], {
    oil: 8,
    sample: 1,
    zero: 0,
  });
  await picker.show();
  expect(labelled(oil.name + ': 2').children).toBe(2);
  expect(labelled(more).disabled).toBe(true);
  const add = one({ label: 'Dodaj · 20,03\u00a0zł' });
  expect(add.disabled).toBe(false);
  await act(async () => add.onPress!());
  const lines = picker.onAdd.mock.calls[0]![0];
  expect(lines).toMatchObject([
    { product: { id: 'oil' }, quantity: 2, totalGrosze: 2002 },
    { product: { id: 'sample' }, quantity: 1, totalGrosze: 1 },
  ]);
  const products = lines.reduce((sum, line) => sum + line.totalGrosze, 0);
  expect(checkoutAmounts(1000, products, '10,01', 0, 0).validDiscount).toBe(false);
  expect(checkoutAmounts(1000, products, '10,00', 0, 0)).toMatchObject({
    validDiscount: true,
    total: 2003,
  });
});

it('blocks scans and edits while saving and preserves the choice for retry', async () => {
  const picker = sheet([oil], { oil: 1 });
  await picker.show(true);
  await act(async () => labelled(search).onChangeText!('oil-30'));
  await act(async () => labelled(search).onSubmitEditing!());
  expect(labelled(more).disabled).toBe(true);
  expect(labelled(less).disabled).toBe(true);
  expect(one({ a11yLabel: t.visit.close }).disabled).toBe(true);
  expect(one({ label: 'Dodaj · 10,01\u00a0zł' }).busy).toBe(true);
  await picker.show(false, 'Offline');
  one({ children: 'Offline' });
  await act(async () => labelled(search).onSubmitEditing!());
  await act(async () => one({ label: 'Dodaj · 20,02\u00a0zł' }).onPress!());
  expect(picker.onAdd).toHaveBeenCalledWith([
    expect.objectContaining({ quantity: 2, totalGrosze: 2002 }),
  ]);
});

it('keeps corrections on the selected sale even for a deleted product with no seller', async () => {
  const sale = {
    id: 'a',
    productId: oil.id,
    name: oil.name,
    quantity: 2,
    unitPriceGrosze: 1001,
    totalGrosze: 2002,
    saleStaffName: 'Ada',
  };
  const removed = {
    ...sale,
    id: 'b',
    productId: null,
    saleStaffName: null,
    saleStaffId: null,
    quantity: 1,
    totalGrosze: 1001,
  };
  const correct = (item: VisitProductSales['sales'][number]) =>
    h(MockControl, { testID: 'correction' }, item.id);
  const onSell = jest.fn();
  await render(
    h(BillSales, {
      ...common,
      sales: [sale, removed],
      cardId: () => null,
      disabled: true,
      correct,
      onSell,
    }),
  );
  const first = 'Olejek ×\u00a02 · 30\u00a0ml · specjalista Ada · 20,02\u00a0zł';
  const second = 'Olejek · 30\u00a0ml · ' + t.businessMenu.orders.withoutStaff + ' · 10,01\u00a0zł';
  expect(labelled(words.sale).disabled).toBe(true);
  expect(StyleSheet.flatten(labelled(first).style)?.flexWrap).toBe('wrap');
  await act(async () => labelled(first).onPress!());
  expect(one({ testID: 'correction' }).children).toBe('a');
  await act(async () => labelled(second).onPress!());
  expect(one({ testID: 'correction' }).children).toBe('b');
  expect(labelled(first).accessibilityState?.expanded).toBe(false);
  expect(labelled(second).accessibilityState?.expanded).toBe(true);
  await act(async () => labelled(second).onPress!());
  expect([...mounted].some((c) => c.testID === 'correction')).toBe(false);
});

it('ignores a late photo after switching rows and announces the new sale while busy', async () => {
  let finish!: (value: { photoId: string }) => void;
  const pending = new Promise<{ photoId: string }>((resolve) => {
    finish = resolve;
  });
  const catalogCard = jest
    .fn()
    .mockImplementationOnce(() => pending)
    .mockImplementationOnce(async () => ({ photoId: 'new' }));
  const photoApi = Object.assign(
    new BusinessApi('https://example.test', { get: async () => null, set: async () => {} }),
    { catalogCard },
  );
  const onSell = jest.fn();
  const row = (id: string, busy: boolean) =>
    render(
      h(SaleProductRow, {
        api: photoApi,
        salon,
        t,
        words,
        product: { ...oil, id, catalogProductId: id },
        price: '10,01 zł',
        added: busy ? 1 : 0,
        busy,
        onSell,
      }),
    );
  await row('old', false);
  await row('new', false);
  const label = fill(t.products.addSaleFor, { name: oil.name });
  await act(async () => labelled(label).onPress!());
  expect(onSell).toHaveBeenCalledWith('new');
  await row('new', true);
  await act(async () => finish({ photoId: 'old' }));
  expect([...mounted].flatMap((c) => (c.source ? [c.source.uri] : []))).toEqual([
    'https://example.test/v1/public/photos/new',
  ]);
  expect(labelled(label)).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
    accessibilityHint: ['10,01 zł', fill(t.products.stockLeft, { n: '2' }), 'dodano: 1'].join(
      ' · ',
    ),
  });
});
