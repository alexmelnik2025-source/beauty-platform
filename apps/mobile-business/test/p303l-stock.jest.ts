import { StocktakeCard } from '../src/screens/StocktakeCard';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { fill } from '../src/i18n';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { ShopStock } from '../../shared/shopStock';
import { stockWords } from '../../shared/shopStockWords';
import { BusinessApi, type Product } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';

// Keep React state and effects real. Capture only mounted native controls and messages.
type Control = {
  editable?: boolean;
  a11yLabel?: string;
  error?: string;
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean | string;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function mockContainer({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockContainer,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: mockControl,
  TextInput: mockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Card: mockContainer,
  Button: mockControl,
  Pressable: mockControl,
  ErrorText: mockControl,
}));
jest.mock('../src/FormScrollView', () => ({
  FormCard: mockContainer,
  FormGroup: mockContainer,
  FormButton: mockControl,
}));
jest.mock('../src/formFields', () => ({ FormField: mockControl }));
jest.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: jest.fn() }));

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
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const render = (node: ReactNode) => act(async () => root.render(node));
const messages = () =>
  [...mounted].map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const find = (label: string) =>
  [...mounted].find((c) => (c.label ?? c.accessibilityLabel) === label);
function control(label: string) {
  const item = find(label);
  if (!item) throw new Error('Missing control: ' + label);
  return item;
}
const press = (label: string) =>
  act(async () => {
    const item = control(label);
    expect(item.disabled).not.toBe(true);
    await item.onPress!();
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
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const w = stockWords.pl;
const stock: ShopStock = {
  version: 'v1',
  stockQuantity: null,
  free: null,
  held: 0,
  pending: null,
  lots: [],
  canAssign: false,
  priceGrosze: 2500,
  compareAtPriceGrosze: null,
};
const panel = (onReload = async () => {}) =>
  render(
    createElement(ShopStockPanel, {
      api,
      salon,
      t,
      locale: 'pl',
      productId: 'p',
      onReload,
    }),
  );

it('distinguishes the same LOT code from two manufacturers for both actions', async () => {
  const lots = ['Lab', 'Bio'].map((manufacturer) => ({
    id: manufacturer,
    manufacturer,
    code: 'A1',
    quantity: 1,
    held: 0,
    expiresOn: null,
    paoMonths: 12,
    status: 'approved' as const,
  }));
  jest.spyOn(api, 'shopStock').mockResolvedValue({ ...stock, lots });
  await panel();
  await press(w.title);
  for (const action of [w.count, w.editLabel]) {
    const names = [...mounted]
      .filter((c) => c.label === action + ' · A1')
      .map((c) => c.a11yLabel ?? c.label);
    expect(names).toEqual([action + ' · A1 · Lab', action + ' · A1 · Bio']);
  }
});

it('keeps the manufacturer error when editing a different field', async () => {
  jest.spyOn(api, 'shopStock').mockResolvedValue({ ...stock, canAssign: true, pending: 2 });
  await panel();
  await press(w.title);
  await press(w.add);
  await press(t.products.save);
  expect(control(w.manufacturer).error).toBe(w.required);
  await act(async () => control(w.quantity).onChangeText!('1'));
  expect(control(w.manufacturer).error).toBe(w.required);
  await act(async () => control(w.manufacturer).onChangeText!('Lab'));
  expect(control(w.manufacturer).error).toBeUndefined();
});

it('retries a failed price refresh without submitting the promotion twice', async () => {
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...stock, compareAtPriceGrosze: 3000 })
    .mockResolvedValue(stock);
  const reload = jest.fn(async () => {}).mockRejectedValueOnce(new Error());
  await panel(reload);
  await press(w.title);
  await press(w.end);
  expect(messages()).toContain(t.error.network + ' ' + w.reload);
  await press(t.retry);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.filter((call) => call[3])).toHaveLength(1);
  expect(find(t.retry)).toBeUndefined();
});

it('protects restored counts until a failed read is retried', async () => {
  const product = { id: 'p', name: 'Wax', stockQuantity: 3 } as Product;
  const store = createDraftStore();
  store.set('stocktake.org.loc.counts', {}, { p: { value: '4', before: 3 } });
  const read = jest
    .spyOn(api, 'products')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ products: [product], sold30Days: [], reserved: [] });
  await render(
    createElement(FormDrafts, {
      store,
      children: createElement(StocktakeCard, {
        api,
        salon,
        t,
        products: [product],
        onRefresh: jest.fn(),
        onSaved: jest.fn(),
      }),
    }),
  );
  const label = fill(t.products.stocktakeCount, { name: 'Wax' });
  expect(control(label)).toMatchObject({ editable: false, value: '4' });
  await press(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(control(label)).toMatchObject({ editable: true, value: '4' });
});

it('keeps the first promotion pending on a second tap before render', async () => {
  let finish!: (value: ShopStock) => void;
  const pending = new Promise<ShopStock>((resolve) => {
    finish = resolve;
  });
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...stock, compareAtPriceGrosze: 3000 })
    .mockReturnValueOnce(pending);
  await panel();
  await press(w.title);
  await act(async () => {
    const end = control(w.end).onPress!;
    end();
    end();
  });
  const retry = find(t.retry);
  const loading = messages().includes(t.loading);
  await act(async () => finish(stock));
  expect(retry).toBeUndefined();
  expect(loading).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

it('shows the empty stocktake without offering to save', async () => {
  await render(
    createElement(StocktakeCard, {
      api,
      salon,
      t,
      products: [],
      onRefresh: jest.fn(),
      onSaved: jest.fn(),
    }),
  );
  expect(messages()).toContain(t.products.empty);
  expect(control(t.products.stocktakeSave).disabled).toBe(true);
});
