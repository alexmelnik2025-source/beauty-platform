import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type CounterProduct, type CatalogProduct } from '../src/api';
import { StyleSheet, type ViewStyle, type StyleProp } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { cartLines, changeCount } from '../src/counterSale';
import { CounterProductList } from '../src/screens/CounterProductList';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { ProductPhoto } from '../src/screens/SaleProductRow';
import { useCounterProducts } from '../src/screens/useCounterProducts';

type Props = {
  children?: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Props>();
function useMounted(props: Props) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockControl(props: Props) {
  useMounted(props);
  return null;
}
function MockGroup(props: Props) {
  useMounted(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: MockControl,
  TextInput: MockControl,
  Image: MockControl,
  PixelRatio: { getFontScale: () => 2 },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockGroup,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, Card: MockGroup }));

const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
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
function product(name: string, available: number | null = null): CounterProduct {
  return { id: name, name, priceGrosze: 1250, available, barcode: null, catalogProductId: null };
}
const t = DICTIONARIES.pl;
let state: ReturnType<typeof useCounterProducts>;
function Catalog({
  locationId = salon.locationId,
  active = true,
}: {
  locationId?: string;
  active?: boolean;
}) {
  state = useCounterProducts(api, t, { ...salon, locationId }, active);
  return null;
}

it('rejects duplicate ids instead of showing the first price and charging the last', async () => {
  const oil = product('Oil', 1);
  const items = [oil, { ...oil, priceGrosze: 2500 }];
  jest.spyOn(api, 'counterProducts').mockResolvedValueOnce([oil]).mockResolvedValueOnce(items);
  await act(async () => root.render(h(Catalog, {})));
  const cart = changeCount(changeCount({}, oil, 1), oil, 1);
  expect(cart).toEqual({ Oil: 1 });
  await act(async () => {
    await state.load();
  });
  expect(state.error).toBe(t.error.generic);
  expect(cartLines(cart, state.products!)).toMatchObject([{ quantity: 1, totalGrosze: 1250 }]);
});

it('hides the previous catalog on a location switch and ignores completion after leaving', async () => {
  let finish!: (items: CounterProduct[]) => void;
  const late = new Promise<CounterProduct[]>((resolve) => {
    finish = resolve;
  });
  const read = jest
    .spyOn(api, 'counterProducts')
    .mockResolvedValueOnce([product('Oil')])
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce([]);
  await act(async () => root.render(h(Catalog, {})));
  await act(async () => root.render(h(Catalog, { locationId: 'other' })));
  expect(state.products).toBeNull();
  await act(async () => root.render(h(Catalog, { locationId: 'other', active: false })));
  expect(read.mock.calls[1]?.[2]?.aborted).toBe(true);
  await act(async () => finish([product('Late')]));
  expect(state.products).toBeNull();
  await act(async () => root.render(h(Catalog, { locationId: 'other' })));
  expect(state.products).toEqual([]);
});

it('retries an incomplete photo response on remount but caches explicit null', async () => {
  const read = jest
    .spyOn(api, 'catalogCard')
    .mockResolvedValueOnce({} as CatalogProduct)
    .mockResolvedValue({ photoId: null } as CatalogProduct);
  for (const key of [1, 2, 3])
    await act(async () => root.render(h(ProductPhoto, { key, api, salon, cardId: 'card' })));
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps the search label visible and accessible with large text on a narrow screen', async () => {
  const name = 'Długi '.repeat(30);
  await act(async () =>
    root.render(h(CounterProductList, { api, salon, t, locale: 'pl', products: [product(name)] })),
  );
  const controls = [...mounted];
  const row = controls.find((p) => p.testID === 'counter-product');
  expect(StyleSheet.flatten(row?.style)?.flexWrap).toBe('wrap');
  expect(controls.find((p) => p.onChangeText)?.accessibilityLabel).toBe(counterSaleWords.pl.search);
  expect(controls.map((p) => p.children)).toEqual(
    expect.arrayContaining([counterSaleWords.pl.search, name]),
  );
});
