import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { Dimensions, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { BusinessApi, type Product, type CounterProduct } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { StaffShopScreen } from '../src/screens/StaffShopScreen';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import { ShopBack } from '../src/screens/ShopBack';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { simpleShopWords } from '../src/screens/simpleShopWords';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityLiveRegion?: string;
  children?: ReactNode;
  disabled?: boolean;
  value?: boolean | string;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onValueChange?: (value: boolean) => void;
};
const mounted = new Set<Control>();
const mockBack = new Set<() => boolean>();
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
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      mockBack.add(handler);
      return { remove: () => mockBack.delete(handler) };
    },
  },
  View: mockContainer,
  Text: mockControl,
  Switch: mockControl,
  TextInput: mockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  BusinessNetworkContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  Card: mockContainer,
  Button: mockControl,
  Pressable: mockControl,
  ErrorText: mockControl,
  Heading: mockControl,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockContainer }));
jest.mock('../src/screens/VisitActionLayout', () => ({ VisitActionLayout: mockContainer }));
jest.mock('../src/screens/VisitCards', () => ({}));
jest.mock('../src/screens/ProductSalesSection', () => ({}));
jest.mock('../src/screens/SaleProductRow', () => ({ ProductPhoto: () => null }));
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
const shop = simpleShopWords.pl;
const product: Product = {
  id: 'p',
  name: 'Clay',
  active: true,
  priceGrosze: 2500,
  stockQuantity: null,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: null,
  catalogProductId: 'card',
  inSalonShop: false,
  inMarketplace: false,
};
const w = counterSaleWords.pl;
const item: CounterProduct = {
  id: product.id,
  name: 'Odżywka do włosów '.repeat(5),
  barcode: null,
  catalogProductId: 'card',
  priceGrosze: 2500,
  available: 1,
};
const staff = (onBack: () => void) =>
  h(StaffShopScreen, {
    api,
    t,
    locale: 'pl',
    salon: { ...salon, role: 'staff' },
    timeZone: 'Europe/Warsaw',
    mayFindClients: false,
    onBack,
  });
async function hardwareBack() {
  expect(mockBack.size).toBe(1);
  await act(async () => {
    expect([...mockBack][0]!()).toBe(true);
  });
}

it('keeps the staff list read-only, enables quantities only in a sale and reloads on Back', async () => {
  const exit = jest.fn<() => void>();
  const sellers = jest.spyOn(api, 'staff').mockResolvedValue([]);
  const read = jest
    .spyOn(api, 'counterProducts')
    .mockResolvedValueOnce([item])
    .mockResolvedValueOnce([item])
    .mockResolvedValueOnce([]);
  const more = fill(w.more, { name: item.name });
  await render(staff(exit));
  expect(messages()).toContain(item.name);
  expect([...mounted].filter((c) => c.onPress).map((c) => c.accessibilityLabel ?? c.label)).toEqual(
    [t.shop.back, w.title],
  );
  expect([...mounted].some((c) => c.onValueChange)).toBe(false);
  await press(w.title);
  await press(more);
  expect(control(fill(w.less, { name: item.name })).accessibilityRole).toBe('button');
  expect(sellers).not.toHaveBeenCalled();
  await hardwareBack();
  expect(exit).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(3);
  expect([...mounted].find((c) => c.children === w.noProducts)?.accessibilityLiveRegion).toBe(
    'polite',
  );
  expect(messages()).not.toContain(item.name);
  expect(find(w.search)).toBeUndefined();
  await press(t.shop.back);
  expect(exit).toHaveBeenCalledTimes(1);
});

it('ignores a late staff catalogue after entering a sale and returning to an empty shop', async () => {
  let resolve!: (items: CounterProduct[]) => void;
  const pending = new Promise<CounterProduct[]>((done) => {
    resolve = done;
  });
  const read = jest
    .spyOn(api, 'counterProducts')
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([item])
    .mockResolvedValueOnce([]);
  const exit = jest.fn<() => void>();
  await render(staff(exit));
  const openSale = control(w.title).onPress!;
  await act(async () => {
    openSale();
    openSale();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[0]?.[2]?.aborted).toBe(true);
  expect(messages()).toContain(item.name);
  await press('‹ ' + t.shop.title);
  await act(async () => resolve([item]));
  expect(messages()).toContain(w.noProducts);
  expect(messages()).not.toContain(item.name);
  expect(exit).not.toHaveBeenCalled();
  await hardwareBack();
  expect(exit).toHaveBeenCalledTimes(1);
  await render(null);
  expect(mockBack.size).toBe(0);
});

function details(current: Product, onReload: () => Promise<void>, onBack: () => void) {
  return h(
    Fragment,
    null,
    h(ShopBack, { label: '‹ ' + t.shop.title, a11yLabel: t.shop.back, onPress: onBack }),
    h(ProductVisibility, {
      api,
      salon,
      t,
      locale: 'pl',
      product: current,
      more: false,
      catalogReady: true,
      onReload,
      children: null,
    }),
  );
}

it('keeps a linked product hidden until a retry confirms salon visibility and inventory refreshes', async () => {
  const visible = { ...product, inSalonShop: true };
  const save = jest
    .spyOn(api, 'updateProduct')
    .mockResolvedValueOnce({ ...visible, id: 'another' })
    .mockResolvedValueOnce(visible);
  const reload = jest.fn(async () => {});
  const back = jest.fn<() => void>();
  await render(details(product, reload, back));
  expect(messages()).toContain(t.shop.marketNeedsSalonShop);
  expect(control(shop.market)).toMatchObject({ value: false, disabled: true });
  const show = () => act(async () => control(shop.salon).onValueChange!(true));
  await show();
  expect(messages()).toContain(t.error.generic);
  expect(control(shop.salon)).toMatchObject({ value: false, disabled: false });
  expect(control(shop.market).disabled).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  await show();
  expect(save.mock.calls).toEqual(Array(2).fill(['org', 'loc', 'p', { inSalonShop: true }]));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(find(shop.market)).toBeUndefined();
  await render(details(visible, reload, back));
  expect(control(shop.market)).toMatchObject({ value: false, disabled: false });
  expect(messages()).not.toContain(t.error.generic);
  expect(control(t.shop.back).accessibilityRole).toBe('button');
  expect(StyleSheet.flatten(control(t.shop.back).style)).toMatchObject({
    maxWidth: '100%',
    minHeight: 44,
  });
  await press(t.shop.back);
  expect(back).toHaveBeenCalledTimes(1);
});

it('allows withdrawing a listing after publication rights are revoked without offering republication', async () => {
  const listed = { ...product, inSalonShop: true, inMarketplace: true, canPublishToMarket: false };
  const withdrawn = { ...listed, inMarketplace: false };
  const save = jest.spyOn(api, 'updateProduct').mockResolvedValue(withdrawn);
  const reload = jest.fn(async () => {});
  const back = jest.fn<() => void>();
  await render(details(listed, reload, back));
  expect(control(shop.market)).toMatchObject({ value: true, disabled: false });
  await act(async () => control(shop.market).onValueChange!(false));
  expect(save).toHaveBeenCalledWith('org', 'loc', 'p', { inMarketplace: false });
  expect(reload).toHaveBeenCalledTimes(1);
  await render(details(withdrawn, reload, back));
  expect(find(shop.market)).toBeUndefined();
  expect(control(shop.salon).value).toBe(true);
});
