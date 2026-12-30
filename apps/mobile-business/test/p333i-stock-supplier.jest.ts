import { DeliverySupplierPicker, supplierOptions } from '../src/screens/DeliverySupplierPicker';
import { sellerFields, sellerSubmission } from '../src/screens/sellerProfile';
import type { SellerProfile } from '../src/api';
import { fill } from '../src/i18n';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { ShopStock } from '../../shared/shopStock';
import { stockWords } from '../../shared/shopStockWords';
import { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';

// Keep React state and effects real. Capture only mounted native controls and messages.
type Control = {
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; expanded?: boolean };
  numberOfLines?: number;
  role?: string;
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
  return props.accessibilityRole === 'radio' ? props.children : null;
}
function mockContainer({ children }: Control) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockContainer,
  Modal: mockContainer,
  KeyboardAvoidingView: mockContainer,
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
  }: {
    data: { value: string; label: string }[];
    renderItem: (row: { item: { value: string; label: string } }) => ReactNode;
    ListEmptyComponent: ReactNode;
  }) =>
    data.length
      ? data.map((item) => createElement(mockContainer, { key: item.value }, renderItem({ item })))
      : ListEmptyComponent,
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

it.each([{ held: undefined }, { priceGrosze: undefined }, { lots: [{ id: 'lot' }] }])(
  'offers a read retry for incomplete stock %#',
  async (partial) => {
    const request = jest
      .spyOn(api, 'shopStock')
      .mockResolvedValueOnce({ ...stock, ...partial } as unknown as ShopStock)
      .mockResolvedValue(stock);
    await panel();
    await press(w.title);
    await press(t.retry);
    expect(request).toHaveBeenLastCalledWith('org', 'loc', 'p', undefined);
    expect(messages()).toContain(w.untracked);
  },
);

it('submits one promotion change and does not reload the departed screen', async () => {
  let finish!: (value: ShopStock) => void;
  const pending = new Promise<ShopStock>((resolve) => {
    finish = resolve;
  });
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...stock, compareAtPriceGrosze: 3000 })
    .mockReturnValueOnce(pending);
  const reload = jest.fn(async () => {});
  await panel(reload);
  await press(w.title);
  const end = control(w.end).onPress!;
  act(() => {
    end();
    end();
  });
  expect(request).toHaveBeenCalledTimes(2);
  await render(null);
  await act(async () => finish(stock));
  expect(reload).not.toHaveBeenCalled();
});

it('keeps All for absent or malformed supplier lists', () => {
  const all = t.products.supplierAll;
  for (const names of [null, {}, [], [null, 42, '  ']]) {
    expect(supplierOptions(names as string[], all, '')).toEqual([{ value: '', label: all }]);
  }
});

it('announces empty search and selects a long supplier once at 320px and 200% text', async () => {
  const name = 'Laboratorium '.repeat(8).trim();
  const onChange = jest.fn();
  const label = t.products.supplier;
  await render(
    createElement(DeliverySupplierPicker, {
      t,
      suppliers: [name],
      value: '',
      disabled: false,
      onChange,
    }),
  );
  const trigger = label + ': ' + t.products.supplierAll;
  await press(trigger);
  const search = control(fill(t.salon.choiceSearch, { what: label })).onChangeText!;
  await act(async () => search('zzz'));
  expect([...mounted].find((c) => c.role === 'status')?.children).toBe(t.salon.choiceNone);
  await act(async () => search(''));
  expect(control(t.products.supplierAll).accessibilityState?.checked).toBe(true);
  expect(control(name).accessibilityRole).toBe('radio');
  expect(messages()).toContain(name);
  expect([...mounted].every((c) => !c.numberOfLines)).toBe(true);
  const select = control(name).onPress!;
  act(() => {
    select();
    select();
    search('late');
  });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(name);
  expect(control(trigger).accessibilityState?.expanded).toBe(false);
});

it.each([undefined, 'unknown', 'blocked'])('does not submit a seller with status %s', (status) => {
  const data = { seller: { version: 1, status }, agreementVersion: '1' } as SellerProfile;
  const values = { ...sellerFields(null), sellerType: 'salon' };
  expect(sellerSubmission(data, values, true)).toBeNull();
});

it('only reads on double retry after an incomplete write response', async () => {
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...stock, compareAtPriceGrosze: 3000 })
    .mockResolvedValueOnce({ ...stock, held: undefined } as unknown as ShopStock)
    .mockResolvedValue(stock);
  await panel();
  await press(w.title);
  await press(w.end);
  const retry = control(t.retry).onPress!;
  await act(async () => {
    await Promise.all([retry(), retry()]);
  });
  expect(request.mock.calls.map((call) => call[3])).toEqual([
    undefined,
    { action: 'promotion', version: 'v1', priceGrosze: null },
    undefined,
  ]);
  expect(messages()).toContain(w.untracked);
});
