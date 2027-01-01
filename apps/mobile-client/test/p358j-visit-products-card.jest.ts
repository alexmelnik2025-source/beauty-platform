import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { Fragment, act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FlatList, Pressable, Text } from 'react-native';
import { ApiError, ClientApi, type VisitProducts } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitProductsCard } from '../src/screens/VisitProductsCard';
import { visitProductsWords } from '../src/screens/visitProductsWords';
import { cartText } from '../src/shop';

jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
type Product = VisitProducts['available'][number];
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    Modal: children,
    KeyboardAvoidingView: children,
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    TextInput: () => null,
    useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
    FlatList: jest.fn(
      ({
        data,
        renderItem,
      }: {
        data: Product[];
        renderItem: (args: { item: Product }) => ReactNode;
      }) => data.map((item) => h(Fragment, { key: item.id }, renderItem({ item }))),
    ),
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    ActivityIndicator: () => null,
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  };
});
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const t = DICTIONARIES.en;
const words = visitProductsWords.en;
const empty: VisitProducts = {
  currency: 'PLN',
  totalGrosze: 0,
  canChange: true,
  reservations: [],
  available: [],
};
const title = 'Conditioner';
const product: Product = {
  id: 'conditioner',
  name: title + ' (250 ml)',
  brand: 'Salon',
  photoId: null,
  priceGrosze: 2500,
  available: true,
};
const selection: VisitProducts = {
  ...empty,
  available: [product],
  totalGrosze: 2500,
  reservations: [
    {
      id: 'r',
      productId: product.id,
      name: product.name,
      quantity: 1,
      status: 'reserved',
      unitPriceGrosze: 2500,
      totalGrosze: 2500,
      photoId: null,
      createdAt: '',
    },
  ],
};

const plus = t.visitProducts.reserve + ': ' + product.name;
const minus = cartText.en.decrease + ': ' + product.name;

function control(label: string) {
  const props = jest
    .mocked(Pressable)
    .mock.calls.findLast(([p]) => p.accessibilityLabel === label)?.[0];
  expect(props).toBeDefined();
  return props!;
}

async function press(label: string, twice = false) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  jest.mocked(Pressable).mockClear();
  jest.mocked(Text).mockClear();
  await act(async () => {
    button.onPress!({} as never);
    if (twice) button.onPress!({} as never);
  });
}

async function open(data: VisitProducts) {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'visitProducts').mockResolvedValueOnce(data);
  const onTotal = jest.fn<(amount: number) => void>();
  await act(async () => {
    root.render(
      h(VisitProductsCard, {
        api,
        t,
        locale: 'en',
        completed: false,
        visitId: 'visit',
        showEmpty: true,
        onTotal,
      }),
    );
  });
  await press(t.visitProducts.add);
  return { api, read, onTotal };
}

it('keeps a sold-out reservation removable at 320 px and empties the card on a double minus tap', async () => {
  const { api, onTotal } = await open({
    ...selection,
    available: [{ ...product, available: false }],
  });
  let finish!: (data: VisitProducts) => void;
  const remove = jest.spyOn(api, 'unreserveProduct').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  expect(jest.mocked(FlatList).mock.lastCall?.[0].numColumns).toBe(1);
  expect(control(plus)).toMatchObject({
    disabled: true,
    accessibilityHint: t.visitProducts.unavailable,
  });
  await press(minus, true);
  expect(remove.mock.calls).toEqual([['visit', 'r']]);
  expect(control(minus).disabled).toBe(true);
  jest.mocked(Pressable).mockClear();
  await act(async () => finish(empty));
  expect(onTotal.mock.calls).toEqual([[2500], [0]]);
  expect(jest.mocked(Text).mock.lastCall?.[0]).toMatchObject({
    role: 'status',
    children: words.empty,
  });
  expect(Pressable).not.toHaveBeenCalled();
});

it('blocks only the sold-out item when the stock refresh also fails', async () => {
  const other = { ...product, id: 'oil', name: 'Oil' };
  const { api, read, onTotal } = await open({ ...empty, available: [product, other] });
  jest.spyOn(api, 'reserveProduct').mockRejectedValue(new ApiError(409, '', 'OUT_OF_STOCK'));
  read.mockRejectedValueOnce(new TypeError('offline'));
  await press(plus);
  expect(read).toHaveBeenCalledTimes(2);
  expect(control(plus)).toMatchObject({
    disabled: true,
    accessibilityHint: t.visitProducts.unavailable,
  });
  expect(control(t.visitProducts.reserve + ': ' + other.name).disabled).toBe(false);
  expect(onTotal.mock.calls).toEqual([[0]]);
});

it('uses the confirmed reservation after an incomplete write response without replaying it', async () => {
  const { api, read, onTotal } = await open({ ...empty, available: [product] });
  const reserve = jest.spyOn(api, 'reserveProduct').mockResolvedValue({
    ...selection,
    available: undefined,
    totalGrosze: 9999,
  } as unknown as VisitProducts);
  read.mockResolvedValueOnce(selection);
  await press(plus);
  expect(read).toHaveBeenCalledTimes(2);
  expect(reserve.mock.calls).toEqual([['visit', product.id, 1]]);
  expect(onTotal.mock.calls).toEqual([[0], [2500]]);
  expect(control(minus).disabled).toBe(false);
});
