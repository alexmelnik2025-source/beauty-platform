import { act, createElement, useLayoutEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Product } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl as t } from '../src/locales/pl';
import { StockToolsSection } from '../src/screens/StockToolsSection';
import { fill } from '../src/i18n';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';
import { stockWords } from '../../shared/shopStockWords';
import type { ShopStock } from '../../shared/shopStock';

type Control = {
  children?: ReactNode;
  error?: string;
  testID?: string;
  accessibilityLabel?: string;
  'aria-invalid'?: boolean;
  disabled?: boolean;
  label?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  value?: string;
};
const controls = new Set<Control>();
function ControlSpy(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.testID === 'delivery-suppliers' ? props.children : null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: ({ children, testID }: Control) =>
    testID === 'delivery-suppliers' ? createElement(ControlSpy, { testID, children }) : children,
  Text: ControlSpy,
  Modal: container,
  KeyboardAvoidingView: container,
  FlatList: ({
    data,
    renderItem,
  }: {
    data: { value: string; label: string }[];
    renderItem: (row: { item: { value: string; label: string } }) => ReactNode;
  }) =>
    data.map((item) =>
      createElement(container, { key: item.value, children: renderItem({ item }) }),
    ),
  TextInput: ControlSpy,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/FormScrollView', () => ({
  FormCard: container,
  FormGroup: container,
  FormButton: ControlSpy,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ControlSpy,
  Pressable: ControlSpy,
  ErrorText: ControlSpy,
}));
vi.mock('../src/formFields', () => ({ FieldError: () => null, FormField: ControlSpy }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  role: 'owner' as const,
  currency: 'PLN',
};
const p = t.products;
const came = (name: string) => fill(p.deliveryCame, { name });
const count = (name: string) => fill(p.stocktakeCount, { name });
function product(id: string, stockQuantity: number, supplier: string | null = null) {
  return { id, name: id, active: true, stockQuantity, supplier, priceGrosze: 2500 } as Product;
}
function find(label: string) {
  return [...controls].find((c) => (c.label ?? c.accessibilityLabel) === label);
}
function control(label: string) {
  const item = find(label);
  if (!item) throw new Error('Missing control: ' + label);
  return item;
}
const edit = (label: string, value: string) => act(async () => control(label).onChangeText!(value));
const press = (label: string, twice = false) =>
  act(async () => {
    const item = control(label);
    expect(item.disabled).not.toBe(true);
    const first = item.onPress!();
    if (twice) await item.onPress!();
    await first;
  });
const message = (id: string) => [...controls].find((c) => c.testID === id)?.children;
function business() {
  return new BusinessApi('', { get: vi.fn(), set: vi.fn() });
}
async function openDelivery(api: BusinessApi, initial: Product[]) {
  function Warehouse() {
    const [products, setProducts] = useState(initial);
    return createElement(StockToolsSection, {
      api,
      salon,
      t,
      locale: 'pl',
      inventory: { products, reserved: [], sold30Days: [] },
      onProductsChanged: setProducts,
    });
  }
  await act(async () =>
    root.render(
      createElement(FormDrafts, { store: createDraftStore(), children: createElement(Warehouse) }),
    ),
  );
  await press(p.delivery);
}

it('counts from the received balance without suppliers and reconciles a lost zero count receipt', async () => {
  const api = business();
  const received = [product('wax', 5), product('oil', 1)];
  const delivery = vi
    .spyOn(api, 'delivery')
    .mockResolvedValue({ list: received, pieces: 2, products: 1 });
  const read = vi
    .spyOn(api, 'products')
    .mockResolvedValueOnce({ products: received, reserved: [], sold30Days: [] })
    .mockResolvedValueOnce({
      products: [product('oil', 1), product('wax', 0)],
      reserved: [],
      sold30Days: [],
    });
  const stocktake = vi.spyOn(api, 'stocktake').mockRejectedValue(new Error('offline'));
  await openDelivery(api, [product('wax', 3), product('oil', 1)]);
  expect([...controls].some((c) => c.testID === 'delivery-suppliers')).toBe(false);
  for (const value of ['0', '-1', '1.5']) {
    await edit(came('wax'), value);
    expect(control(came('wax'))['aria-invalid']).toBe(true);
    expect(control(fill(p.deliverySave, { n: '0' })).disabled).toBe(true);
  }
  await edit(came('wax'), '2');
  await press(fill(p.deliverySave, { n: '2' }), true);
  expect(delivery).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    [{ productId: 'wax', quantity: 2 }],
    expect.any(String),
  );
  expect(message('delivery-done')).toBe(fill(p.deliveryDone, { pieces: '2', products: '1' }));
  await press(p.stocktake);
  expect(control(count('wax')).value).toBe('5');
  for (const value of ['-2', '0,5']) {
    await edit(count('wax'), value);
    expect(control(count('wax'))['aria-invalid']).toBe(true);
    expect(control(p.stocktakeSave).disabled).toBe(true);
  }
  await edit(count('wax'), '0');
  await press(p.stocktakeSave, true);
  expect(read).toHaveBeenCalledTimes(1);
  expect(stocktake).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    [{ productId: 'wax', quantity: 0, expectedQuantity: 5 }],
    expect.any(String),
  );
  expect(message('stocktake-done')).toBeUndefined();
  expect(control(count('wax')).value).toBe('0');
  await press(p.stocktakeSave, true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(stocktake).toHaveBeenCalledTimes(1);
  expect(message('stocktake-done')).toBe(
    fill(p.stocktakeDone, { changed: '1', missing: '5', extra: '0' }),
  );
  await press(p.stocktake);
  expect(control(count('wax')).value).toBe('0');
  expect(control(p.stocktakeSave).disabled).toBe(true);
});

it('receives only the selected supplier and preserves a hidden line for the next delivery', async () => {
  const api = business();
  const products = ['A', 'B', 'C', 'D', 'E'].map((name) => product('item' + name, 3, name));
  const delivery = vi.spyOn(api, 'delivery').mockRejectedValue(new Error('offline'));
  vi.spyOn(api, 'products').mockResolvedValue({
    products: [...products.slice(0, 4), product('itemE', 7, 'E')],
    reserved: [],
    sold30Days: [],
  });
  const history = vi.spyOn(api, 'stockHistory').mockResolvedValue({
    movements: [
      {
        id: 'receipt',
        kind: 'delivery',
        change: 4,
        quantityAfter: 7,
        at: '2027-01-01T10:00:00Z',
        date: '2027-01-01',
        time: '11:00',
        byName: null,
        note: null,
      },
    ],
  });
  await openDelivery(api, products);
  await edit(came('itemA'), '2');
  await press(p.supplier + ': ' + p.supplierAll);
  await press('E', true);
  expect(find(came('itemA'))).toBeUndefined();
  await edit(came('itemE'), '4');
  await press(fill(p.deliverySave, { n: '4' }), true);
  expect(message('delivery-done')).toBeUndefined();
  expect(control(came('itemE')).value).toBe('4');
  await press(t.day.refresh, true);
  expect(history).toHaveBeenCalledExactlyOnceWith('org', 'loc', 'itemE');
  expect(message('delivery-done')).toBe(fill(p.deliveryDone, { pieces: '4', products: '1' }));
  expect(delivery).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    [{ productId: 'itemE', quantity: 4 }],
    expect.any(String),
  );
  await press(p.delivery);
  expect(control(came('itemA')).value).toBe('2');
  expect(control(came('itemE')).value).toBe('');
  expect(control(fill(p.deliverySave, { n: '2' })).disabled).toBe(false);
});

it('rechecks the lot after a lost count response and shows zero without replaying the write', async () => {
  const api = business();
  const w = stockWords.pl;
  const lot: ShopStock['lots'][number] = {
    id: 'lot',
    manufacturer: 'Lab',
    code: 'L1',
    quantity: 3,
    held: 0,
    expiresOn: null,
    paoMonths: 12,
    status: 'approved',
  };
  const stock: ShopStock = {
    version: 'v1',
    stockQuantity: 3,
    free: 3,
    held: 0,
    pending: 0,
    lots: [lot],
    canAssign: true,
    priceGrosze: 2500,
    compareAtPriceGrosze: null,
  };
  const request = vi
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce(stock)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      ...stock,
      version: 'v2',
      pending: 3,
      lots: [{ ...lot, quantity: 0 }],
    });
  await act(async () =>
    root.render(
      createElement(ShopStockPanel, {
        api,
        salon,
        t,
        locale: 'pl',
        productId: 'wax',
        onReload: async () => {},
      }),
    ),
  );
  await press(w.title);
  await press(w.count + ' · L1');
  for (const value of ['-1', '1.5']) {
    await edit(w.quantity, value);
    await press(p.save);
    expect(control(w.quantity).error).toBe(w.range + ' 0–3');
  }
  expect(request).toHaveBeenCalledTimes(1);
  await edit(w.quantity, '0');
  await press(p.save, true);
  expect(request).toHaveBeenCalledTimes(2);
  await press(t.retry, true);
  expect(request.mock.calls).toEqual([
    ['org', 'loc', 'wax', undefined],
    ['org', 'loc', 'wax', { action: 'count', version: 'v1', lotId: 'lot', quantity: 0 }],
    ['org', 'loc', 'wax', undefined],
  ]);
  await press(w.count + ' · L1');
  expect(control(w.quantity).value).toBe('0');
});
