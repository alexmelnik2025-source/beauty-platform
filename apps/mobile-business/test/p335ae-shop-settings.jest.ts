import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { ShopStock } from '../../shared/shopStock';
import { stockWords } from '../../shared/shopStockWords';
import { ApiError, BusinessApi, type Location } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';

// Keep React state and effects real. Capture only mounted native controls and messages.
type Control = {
  editable?: boolean;
  accessibilityState?: { selected?: boolean };
  style?: { flexBasis?: string };
  message?: string;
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
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  Switch: mockControl,
  View: mockContainer,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: mockControl,
  TextInput: mockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Heading: mockControl,
  Card: mockContainer,
  Button: mockControl,
  Pressable: mockControl,
  ErrorText: mockControl,
}));
jest.mock('../src/FormScrollView', () => ({
  FormCard: mockContainer,
  FormScrollView: mockContainer,
  FormButton: mockControl,
}));
jest.mock('../src/formFields', () => ({ FormField: mockControl, FieldError: mockControl }));
jest.mock('../src/screens/ProductListSection', () => ({
  ProductListSection: ({ header }: { header: ReactNode }) => header,
}));
jest.mock('../src/screens/ShopPolicyRows', () => ({ ShopPolicyRows: () => null }));
jest.mock('../src/screens/CounterSaleScreen', () => ({}));
jest.mock('../src/screens/ShopOrdersScreen', () => ({}));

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
  role: 'manager' as const,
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
const location = {
  id: 'loc',
  version: 3,
  shopFulfillment: ['pickup_at_salon', 'shipping'],
  shippingPriceGrosze: 1200,
  freeShippingFromGrosze: 5000,
  shippingNote: 'note',
} as Location;
const props = { api, salon, t, locale: 'pl' as const };
const shipping = t.shipping;
async function shop() {
  jest.spyOn(api, 'products').mockResolvedValue({ products: [], sold30Days: [], reserved: [] });
  const read = jest.spyOn(api, 'location').mockResolvedValue(location);
  const save = jest.spyOn(api, 'updateLocation').mockResolvedValue({ version: 4 } as Location);
  await render(
    createElement(MyShopScreen, {
      ...props,
      canEdit: true,
      timeZone: 'Europe/Warsaw',
      mayFindClients: false,
      onBack: jest.fn(),
    }),
  );
  return { read, save };
}
const settings = '⚙ ' + t.navigation.shopSettingsTab;
async function openCourier() {
  await press(settings);
  await press(shipping.title);
}
function field(prefix: string) {
  const input = [...mounted].find(
    (c) => c.onChangeText && c.accessibilityLabel?.startsWith(prefix),
  );
  if (!input) throw new Error('Missing input ' + prefix);
  return input;
}
const change = (prefix: string, value: string) =>
  act(async () => {
    field(prefix).onChangeText!(value);
  });
const twice = (label: string) =>
  act(async () => {
    const tap = control(label).onPress!;
    await Promise.all([tap(), tap()]);
  });

it('labels settings at 320px and 200%, validates blank price and clears optional fields once', async () => {
  const { save } = await shop();
  await twice(settings);
  expect(messages()).toContain(t.businessMenu.shopSettings);
  expect(find(shipping.enable)).toBeUndefined();
  await press(shipping.title);
  expect(control(shipping.enable).value).toBe(true);
  expect(messages()).toContain(shipping.enable);
  await change(shipping.price, '  ');
  await change(shipping.threshold, ' ');
  await change(shipping.note, ' ');
  await twice(shipping.save);
  expect(save).not.toHaveBeenCalled();
  expect(field(shipping.price).error).toBe(shipping.invalidAmount);
  expect(field(shipping.threshold).error).toBeUndefined();
  await change(shipping.price, '0');
  await twice(shipping.save);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('org', 'loc', 3, {
    shopFulfillment: location.shopFulfillment,
    shippingPriceGrosze: 0,
    freeShippingFromGrosze: null,
    shippingNote: null,
  });
  expect(messages()).toContain(t.salon.saved);
});

it('shows a server error only at the rejected field and retries with the corrected amount', async () => {
  const { save } = await shop();
  save.mockRejectedValueOnce(
    new ApiError(400, 'Invalid', undefined, [
      { path: 'freeShippingFromGrosze', message: 'invalid' },
    ]),
  );
  await openCourier();
  await press(shipping.save);
  expect(field(shipping.threshold).error).toBe(shipping.invalidAmount);
  expect(field(shipping.price).error).toBeUndefined();
  await change(shipping.threshold, '50,01');
  expect(field(shipping.threshold).error).toBeUndefined();
  await press(shipping.save);
  expect(save).toHaveBeenLastCalledWith(
    'org',
    'loc',
    3,
    expect.objectContaining({ freeShippingFromGrosze: 5001 }),
  );
});

it.each([{}, { version: 3 }])('offers retry instead of editable defaults for %j', async (body) => {
  const { read } = await shop();
  read.mockResolvedValueOnce(body as Location);
  await press(settings);
  expect(find(shipping.title)).toBeUndefined();
  await press(t.retry);
  await press(shipping.title);
  expect(control(shipping.enable).value).toBe(true);
});

it('keeps edits on a malformed save and checks the write before retrying', async () => {
  const { read, save } = await shop();
  save.mockResolvedValueOnce({ ...location, version: 4, shippingPriceGrosze: -1 });
  await openCourier();
  await change(shipping.price, '13,20');
  await press(shipping.save);
  expect(messages()).not.toContain(t.salon.saved);
  expect(field(shipping.price).value).toBe('13,20');
  read.mockResolvedValueOnce({ ...location, version: 4, shippingPriceGrosze: 1320 });
  await press(shipping.save);
  expect(read).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledTimes(1);
  expect(messages()).toContain(t.salon.saved);
});

it('ignores a late save after returning to products', async () => {
  const { save } = await shop();
  let finish!: (value: Location) => void;
  save.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await openCourier();
  await act(async () => {
    control(shipping.save).onPress!();
  });
  await press(t.shop.back);
  await act(async () => finish({ ...location, version: 4 }));
  expect(control(simpleShopWords.pl.sell)).toBeDefined();
  expect(find(shipping.enable)).toBeUndefined();
  expect(messages()).not.toContain(t.salon.saved);
});

it('retries incomplete stock, flags a blank price and submits a promotion once', async () => {
  const request = jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...stock, version: '' })
    .mockResolvedValue(stock);
  const onReload = jest.fn(async () => {});
  await render(createElement(ShopStockPanel, { ...props, productId: 'p', onReload }));
  await press(w.title);
  await twice(t.retry);
  await press(w.promotion);
  await twice(t.products.save);
  expect(field(w.promotion).error).toBe(w.lower);
  await change(w.promotion, '10,50');
  await twice(t.products.save);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenLastCalledWith('org', 'loc', 'p', {
    action: 'promotion',
    version: 'v1',
    priceGrosze: 1050,
  });
  expect(onReload).toHaveBeenCalledTimes(1);
});
