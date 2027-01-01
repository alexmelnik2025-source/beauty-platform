import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type ProductList } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';
import { stockWords } from '../../shared/shopStockWords';
import type { ShopStock } from '../../shared/shopStock';

type Control = {
  label?: string;
  children?: ReactNode;
  header?: ReactNode;
  inventory?: ProductList | null;
  loadFailed?: boolean;
  onPress?: () => Promise<void>;
  accessibilityLabel?: string;
  style?: unknown;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.header ?? props.children ?? null;
}
function mockText(props: Control) {
  mockControl(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockControl,
  Text: mockText,
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/tabPage', () => ({ useTabPage: () => true }));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockText,
  ErrorText: mockText,
  Heading: mockText,
  Pressable: mockControl,
}));
jest.mock('../src/screens/ProductListSection', () => ({ ProductListSection: mockControl }));
jest.mock('../src/FormScrollView', () => ({ FormCard: mockControl }));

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
function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    role: 'owner' as const,
    currency: 'PLN',
  };
  const props = { api, salon, t, locale: 'pl' as const };
  return {
    api,
    shop: () =>
      act(async () =>
        root.render(
          createElement(MyShopScreen, {
            ...props,
            canEdit: true,
            mayFindClients: true,
            timeZone: 'Europe/Warsaw',
            onBack: jest.fn(),
          }),
        ),
      ),
    panel: (productId = 'p') =>
      act(async () =>
        root.render(
          createElement(ShopStockPanel, { ...props, productId, onReload: async () => {} }),
        ),
      ),
  };
}
const list = () => [...mounted].find((c) => 'inventory' in c)!;
const press = (label: string) => [...mounted].find((c) => c.label === label)!.onPress!;
const product = { id: 'p', name: 'Wax', priceGrosze: 2500, active: true, stockQuantity: 0 };
it.each([
  { name: ' ' },
  { stockQuantity: '0' },
  { stockQuantity: undefined },
  { priceGrosze: undefined },
  { id: '' },
])('offers retry for incomplete product %# %j and preserves zero stock', async (partial) => {
  const { api, shop } = setup();
  jest
    .spyOn(api, 'products')
    .mockResolvedValueOnce({ products: [{ ...product, ...partial }] } as unknown as ProductList)
    .mockResolvedValue({ products: [product] } as unknown as ProductList);
  await shop();
  expect(list().inventory).toBeNull();
  expect(list().loadFailed).toBe(true);
  await act(press(t.retry));
  expect(list().inventory).toEqual({ products: [product], sold30Days: [] });
});
it('keeps an empty shop usable with two labelled tiles at large font sizes', async () => {
  const { api, shop } = setup();
  jest.spyOn(api, 'products').mockResolvedValue({ products: [], reserved: [], sold30Days: [] });
  await shop();
  expect(list().inventory?.products).toEqual([]);
  const words = simpleShopWords.pl;
  for (const label of [words.sell, words.hand]) {
    const tile = [...mounted].find((c) => c.accessibilityLabel === label);
    expect(tile?.onPress).toBeDefined();
    const text = [...mounted].find((c) => c.children === label)!;
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
  expect([...mounted].some((c) => c.accessibilityLabel === t.navigation.products)).toBe(false);
});
const w = stockWords.pl;
const zero: ShopStock = {
  version: 'v',
  stockQuantity: 0,
  held: 0,
  free: 0,
  pending: 0,
  canAssign: false,
  lots: [],
  priceGrosze: 2500,
  compareAtPriceGrosze: null,
};
const messages = () => [...mounted].map((c) => c.children).filter((x) => typeof x === 'string');
it('shows zero stock without printing a missing batch balance as null', async () => {
  const { api, panel } = setup();
  const read = jest.spyOn(api, 'shopStock').mockResolvedValue({ ...zero, pending: null });
  await panel();
  const open = press(w.title);
  await act(async () => {
    await Promise.all([open(), open()]);
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(messages()).toContain([w.stock + ' 0', w.held + ' 0', w.free + ' 0'].join(' · '));
});
it('discards a late stock response after moving to another product', async () => {
  const { api, panel } = setup();
  let finish!: (value: ShopStock) => void;
  jest
    .spyOn(api, 'shopStock')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue(zero);
  await panel();
  let pending!: Promise<void>;
  act(() => {
    pending = press(w.title)();
  });
  await panel('other');
  await act(async () => {
    finish({ ...zero, stockQuantity: 9, free: 9 });
    await pending;
  });
  expect(messages().join(' ')).not.toContain(w.stock + ' 9');
  await act(press(w.title));
  expect(messages().join(' ')).toContain(w.pending + ' 0');
});

it('retries inconsistent tracked stock without replacing missing free units with zero', async () => {
  const { api, panel } = setup();
  jest
    .spyOn(api, 'shopStock')
    .mockResolvedValueOnce({ ...zero, free: null })
    .mockResolvedValue(zero);
  await panel();
  await act(press(w.title));
  await act(press(t.retry));
  expect(messages().join(' ')).toContain(w.free + ' 0');
});
