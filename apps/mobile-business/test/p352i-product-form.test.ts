import { act, createElement, isValidElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type ProductList } from '../src/api';
import { StockToolsSection } from '../src/screens/StockToolsSection';
import { DICTIONARIES } from '../src/i18n';
import { ProductForm } from '../src/screens/ProductForm';
import { formWords } from '../src/screens/productFormWords';

type Control = {
  nativeID?: string;
  role?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  value?: string;
  'aria-expanded'?: boolean;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function NativeControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function Group({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  ActivityIndicator: () => null,
  FlatList: () => null,
  View: Group,
  ScrollView: Group,
  KeyboardAvoidingView: Group,
  Text: NativeControl,
  PixelRatio: { getFontScale: () => 2 },
  Image: () => null,
  Pressable: NativeControl,
  TextInput: NativeControl,
}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const t = DICTIONARIES.ru;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  city: 'Warsaw',
  currency: 'PLN',
  orgName: 'Org',
  locationName: 'Salon',
} as const;
const common = { salon, t, locale: 'ru' } as const;
const render = (node: ReactNode) => act(async () => root.render(node));
function control(label: string) {
  const found = [...controls].find(
    (c) =>
      c.accessibilityLabel === label ||
      (isValidElement<Control>(c.children) && c.children.props.children === label),
  );
  if (!found)
    throw new Error(
      'Missing ' + label + ': ' + [...controls].map((c) => c.accessibilityLabel).join(', '),
    );
  return found;
}
const press = (label: string) =>
  act(async () => {
    control(label).onPress!();
  });

const download = vi.fn();
vi.mock('../src/screens/csvTools', () => ({ csvTools: () => ({ download }) }));
const w = formWords.ru;
const p = t.products;
const change = (label: string, value: string) => act(() => control(label).onChangeText!(value));

function expectError(label: string, message: string) {
  const input = control(label);
  expect(input['aria-invalid']).toBe(true);
  expect(input.accessibilityHint).toBe(message);
  const id = input['aria-describedby'];
  expect(id).toBeTruthy();
  expect([...controls].find((c) => c.nativeID === id && c.role === 'alert')?.children).toContain(
    message,
  );
}

async function openForm() {
  const save = vi.fn().mockResolvedValue(undefined);
  const onSaved = vi.fn();
  const api = {
    productForm: () => ({ settings: async () => ({ drafts: [] }), save }),
  } as unknown as BusinessApi;
  await render(
    createElement(ProductForm, { ...common, api, onCancel: vi.fn(), onSaved, vat: null }),
  );
  return { save, onSaved };
}

it('links the required name error to the field and allows a single unpriced draft', async () => {
  const { save, onSaved } = await openForm();
  change(w.name, '   ');
  await press(w.next);
  expectError(w.name, p.nameRequired);
  expect(save).not.toHaveBeenCalled();
  change(w.name, '  Wax  ');
  expect(control(w.name)['aria-describedby']).toBeUndefined();
  const draft = control(w.draft);
  await act(async () => {
    draft.onPress!();
    draft.onPress!();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Wax', status: 'draft', priceGrosze: null }),
  );
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it.each([
  ['0', 0],
  ['12,05', 1205],
] as const)(
  'distinguishes an empty price from %s and rejects negative stock',
  async (price, priceGrosze) => {
    const { save } = await openForm();
    change(w.name, 'Wax');
    await press(w.next);
    expect(control(w.save).disabled).toBe(true);
    change(w.price, '12,345');
    expectError(w.price, p.priceInvalid);
    expect(control(w.save).disabled).toBe(true);
    change(w.price, price);
    expect(control(w.price)['aria-invalid']).toBe(false);
    expect(control(w.save).disabled).toBe(false);
    change(w.stock, '-1');
    expectError(w.stock, p.stockInvalid);
    expect(control(w.save).disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    change(w.stock, '3');
    expect(control(w.stock).accessibilityHint).toBeFalsy();
    expect(control(w.save).disabled).toBe(false);
    await press(w.save);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'active',
        priceGrosze,
        stockQuantity: 3,
        lowStockAt: null,
      }),
    );
  },
);

it('keeps entered values after a barcode conflict and retries with the corrected code', async () => {
  const { save, onSaved } = await openForm();
  save.mockRejectedValueOnce(new ApiError(409, 'Conflict', 'BARCODE_TAKEN'));
  change(w.name, 'Wax');
  await press(w.next);
  change(w.price, '8,5');
  change(w.barcode, 'WAX-001');
  await press(w.save);
  expectError(w.barcode, p.barcodeTaken);
  expect(onSaved).not.toHaveBeenCalled();
  expect(control(w.price).value).toBe('8,5');
  change(w.barcode, 'WAX-002');
  expect(control(w.barcode)['aria-invalid']).toBe(false);
  await press(w.save);
  expect(save).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ barcode: 'WAX-002', priceGrosze: 850 }),
  );
  expect(onSaved).toHaveBeenCalledTimes(1);
});

const historyLabel = t.reports.stockHistoryCsv + ' · ' + t.reports.last30;
function stock(api: BusinessApi, supplier: string) {
  return createElement(StockToolsSection, {
    ...common,
    api,
    onProductsChanged: vi.fn(),
    inventory: {
      products: [
        {
          id: 'a',
          name: 'Wax',
          active: true,
          stockQuantity: 0,
          priceGrosze: 0,
          purchasePriceGrosze: null,
          supplier,
        },
      ],
    } as ProductList,
  });
}

it('locks both exports during a filtered stock request and retries a failed download', async () => {
  const file = { fileName: 'stock.csv', csv: 'name\nWax' };
  let finish!: (value: typeof file) => void;
  const pending = new Promise<typeof file>((resolve) => {
    finish = resolve;
  });
  const stockCsv = vi.fn().mockResolvedValue(file).mockReturnValueOnce(pending);
  const location = vi.fn();
  const api = { stockCsv, location } as unknown as BusinessApi;
  await render(stock(api, 'Acme'));
  await press(p.moreStockActions);
  expect(control(p.moreStockActions)['aria-expanded']).toBe(true);
  await press(p.supplierCsv + ': Acme');
  await press(p.csvToOrder);
  download.mockImplementationOnce(() => {
    throw new Error('Download failed');
  });
  const csv = control(p.stockCsv);
  const history = control(historyLabel);
  await act(async () => {
    csv.onPress!();
    csv.onPress!();
    history.onPress!();
  });
  expect(stockCsv).toHaveBeenCalledTimes(1);
  expect(stockCsv).toHaveBeenCalledWith('org', 'loc', 'ru', 'Acme', true);
  expect(location).not.toHaveBeenCalled();
  expect(control(p.stockCsv).disabled).toBe(true);
  expect(control(historyLabel).disabled).toBe(true);
  await act(async () => finish(file));
  const failed = () =>
    [...controls].some((c) => c.role === 'alert' && c.children === p.stockCsvFailed);
  expect(failed()).toBe(true);
  expect(control(p.stockCsv).disabled).not.toBe(true);
  await press(p.stockCsv);
  expect(stockCsv).toHaveBeenNthCalledWith(2, 'org', 'loc', 'ru', 'Acme', true);
  expect(download).toHaveBeenLastCalledWith(file.fileName, file.csv);
  expect(failed()).toBe(false);
});

it('drops an unavailable supplier from the next export after an inventory refresh', async () => {
  const stockCsv = vi.fn().mockResolvedValue({ fileName: 'stock.csv', csv: 'name\nWax' });
  const api = { stockCsv } as unknown as BusinessApi;
  await render(stock(api, 'Acme'));
  await press(p.moreStockActions);
  await press(p.supplierCsv + ': Acme');
  await render(stock(api, 'Other'));
  await press(p.stockCsv);
  expect(stockCsv).toHaveBeenCalledWith('org', 'loc', 'ru', null, false);
});

it('cancels the catalogue search on exit even if the server responds later', async () => {
  let finish!: (value: { products: { id: string; name: string }[] }) => void;
  const catalogSearch = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const api = {
    catalogSearch,
    productForm: () => ({ settings: async () => ({ drafts: [] }) }),
  } as unknown as BusinessApi;
  const onSaved = vi.fn();
  await render(createElement(ProductForm, { ...common, api, onCancel: vi.fn(), onSaved }));
  change(w.search, 'Wa');
  expect(catalogSearch).toHaveBeenCalledWith(
    'org',
    'loc',
    'Wa',
    expect.objectContaining({ aborted: false }),
  );
  await render(null);
  expect(catalogSearch).toHaveBeenCalledWith(
    'org',
    'loc',
    'Wa',
    expect.objectContaining({ aborted: true }),
  );
  await act(async () => finish({ products: [{ id: 'a', name: 'Wax' }] }));
  expect(onSaved).not.toHaveBeenCalled();
});

it('keeps the offer editable until the name is approved and the seller saves again', async () => {
  const { save, onSaved } = await openForm();
  save.mockResolvedValueOnce({ status: 'pending', ids: [] });
  change(w.name, 'Wax');
  await press(w.next);
  change(w.price, '8,5');
  change(w.barcode, '5901234123457');
  await press(w.save);
  expect([...controls].some((c) => c.children === w.pending)).toBe(true);
  expect(control(w.price).value).toBe('8,5');
  expect(onSaved).not.toHaveBeenCalled();
  save.mockResolvedValueOnce({ status: 'active', ids: ['offer'] });
  await press(w.save);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(onSaved).toHaveBeenCalledTimes(1);
});
