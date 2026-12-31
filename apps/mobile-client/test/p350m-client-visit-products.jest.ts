import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FlatList, Pressable, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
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
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    FlatList: jest.fn(
      ({
        data,
        renderItem,
      }: {
        data: Product[];
        renderItem: (args: { item: Product }) => ReactNode;
      }) => renderItem({ item: data[0]! }),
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
const title = 'Professional extra nourishing conditioner for dry and damaged hair';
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

function setup() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'visitProducts');
  const onTotal = jest.fn<(amount: number) => void>();
  const render = (visitId = 'visit', showEmpty = true) =>
    act(async () => {
      root.render(
        h(VisitProductsCard, {
          api,
          t,
          locale: 'en',
          completed: false,
          visitId,
          showEmpty,
          onTotal,
        }),
      );
    });
  return { api, read, render, onTotal };
}
const texts = () => jest.mocked(Text).mock.calls.map(([p]) => p);
function button(label: string) {
  const props = jest
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === label)?.[0];
  expect(props).toMatchObject({ accessibilityRole: 'button' });
  expect(props?.disabled).toBeFalsy();
  return props!;
}
async function press(label: string) {
  const control = button(label);
  await act(async () => {
    control.onPress!({} as never);
  });
}

it('announces an empty list after loading and reports a zero total', async () => {
  const { read, render, onTotal } = setup();
  read.mockResolvedValue(empty);
  await render();
  expect(texts()).toMatchObject([
    { role: 'status', children: t.loading },
    { role: 'status', children: words.empty },
  ]);
  expect(onTotal).toHaveBeenCalledWith(0);
  expect(Pressable).not.toHaveBeenCalled();
});

it('hides the inline card when the visit is locked and only catalogue products remain', async () => {
  const { read, render, onTotal } = setup();
  read.mockResolvedValue({ ...empty, canChange: false, available: [product] });
  await render('locked', false);
  expect(onTotal).toHaveBeenCalledWith(0);
  expect(Text).not.toHaveBeenCalled();
  expect(Pressable).not.toHaveBeenCalled();
});

it.each<[string, unknown]>([
  ['missing reservations', { ...selection, reservations: undefined }],
  ['unnamed product', { ...selection, available: [{ ...product, name: null }] }],
])('rejects %s without caching the total and retries with fresh data', async (_, partial) => {
  const { read, render, onTotal } = setup();
  read.mockResolvedValueOnce(partial as VisitProducts).mockResolvedValueOnce(empty);
  await render();
  expect(onTotal).not.toHaveBeenCalled();
  expect(texts().some((p) => p.children === words.empty)).toBe(false);
  await press(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(texts().at(-1)).toMatchObject({ role: 'status', children: words.empty });
  expect(onTotal).toHaveBeenCalledWith(0);
});

it('ignores a late reservation and total after moving to an empty visit', async () => {
  const { read, render, onTotal } = setup();
  let resolve!: (value: VisitProducts) => void;
  read
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(empty);
  await render('old');
  await render('new');
  await act(async () => resolve(selection));
  expect(onTotal.mock.calls).toEqual([[0]]);
  expect(Pressable).not.toHaveBeenCalled();
});

it('keeps long names accessible in a single column at 320 px and 200% text', async () => {
  const { read, render } = setup();
  read.mockResolvedValue(selection);
  await render();
  button(t.visitProducts.giveBack + ': ' + product.name);
  await press(t.visitProducts.add);
  expect(jest.mocked(FlatList).mock.lastCall?.[0]).toMatchObject({
    numColumns: 1,
    ListFooterComponent: expect.anything(),
  });
  const name = texts().find((p) => p.accessibilityLabel === product.name);
  expect(name?.children).toBe(title);
  expect(name?.numberOfLines).toBeUndefined();
  expect(texts().some((p) => p.children === 'Salon · 250\u00a0ml')).toBe(true);
  button(cartText.en.decrease + ': ' + product.name);
  button(t.visitProducts.reserve + ': ' + product.name);
});

it('sends one reservation for two immediate taps in the picker', async () => {
  const { api, read, render } = setup();
  read.mockResolvedValue({ ...empty, available: [product] });
  const reserve = jest.spyOn(api, 'reserveProduct').mockResolvedValue(selection);
  await render();
  await press(t.visitProducts.add);
  const add = button(t.visitProducts.reserve + ': ' + product.name);
  await act(async () => {
    add.onPress!({} as never);
    add.onPress!({} as never);
  });
  expect(reserve).toHaveBeenCalledTimes(1);
  button(cartText.en.decrease + ': ' + product.name);
});
