import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ShopOffer, ShopProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { cartText } from '../src/shop';
import { marketWords } from '../src/screens/marketWords';
import { initialCatalog, MarketCatalog } from '../src/screens/market/MarketCatalog';
import { MarketProduct } from '../src/screens/market/MarketProduct';
import { offerRows } from '../src/screens/market/catalog';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityValue?: { min: number; now: number; max: number; text: string };
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  role?: string;
  onPress?: () => void;
  children?: ReactNode;
};
const mounted = new Map<string, Control>();
function useControl(props: Control) {
  const name =
    props.a11yLabel ??
    props.accessibilityLabel ??
    props.label ??
    props.accessibilityRole ??
    props.role;
  useLayoutEffect(() => {
    if (!name) return;
    mounted.set(name, props);
    return () => {
      mounted.delete(name);
    };
  }, [name, props]);
}
function MockText(props: Control) {
  useControl(props);
  return null;
}
function MockControl(props: Control) {
  useControl(props);
  return props.children;
}
type List = { data: ShopProduct[]; numColumns: number; ListHeaderComponent: ReactNode };
let list: List;
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  FlatList: (props: List) => {
    list = props;
    return props.ListHeaderComponent;
  },
  ScrollView: MockControl,
  View: MockControl,
  Text: MockText,
  Switch: MockControl,
  TextInput: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Heading: MockText,
  Button: MockControl,
  Chip: MockControl,
  Pressable: MockControl,
}));
jest.mock('../src/clientLocation', () => ({ clientLocation: async () => ({ lat: 52, lng: 21 }) }));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
jest.mock('../src/screens/market/ProductCard', () => ({
  Heart: () => null,
  ProductPhoto: () => null,
  productType: () => '',
}));

let root: Root;
beforeEach(() => {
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
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const words = marketWords.pl;
const first: ShopOffer = {
  productId: 'oil-a',
  priceGrosze: 200,
  currency: 'PLN',
  available: true,
  fulfillment: ['pickup_at_salon'],
  salon: { name: 'A', slug: 'a', city: 'Warszawa', addressLine: 'Polna 1' },
};
const second = {
  ...first,
  productId: 'oil-b',
  priceGrosze: 400,
  salon: { ...first.salon, name: 'B', slug: 'b' },
};
const oil: ShopProduct = {
  id: 'oil',
  name: 'Oil',
  category: 'other',
  brand: null,
  ean: null,
  description: null,
  photoId: null,
  fromPriceGrosze: 200,
  offers: [first, second],
};
const common = {
  t: pl,
  locale: 'pl' as const,
  basket: new Map(),
  onSave: jest.fn(),
  onBack: jest.fn(),
};

function catalog() {
  const priceBounds = { min: 100, max: 500, currency: 'PLN' };
  const filters = {
    ...initialCatalog.filters,
    currency: 'PLN',
    min: 150,
    max: 200,
    available: true,
  };
  const state = { ...initialCatalog, priceBounds, filters, query: 'oil' };
  const onChange = jest.fn();
  function draw(items: ShopProduct[]) {
    act(() =>
      root.render(
        h(MarketCatalog, {
          ...common,
          state,
          items,
          onChange,
          saved: [],
          busy: false,
          failure: null,
          onRetry: jest.fn(),
          onCart: jest.fn(),
          onToggle: jest.fn(),
          onOpen: jest.fn(),
        }),
      ),
    );
  }
  draw([]);
  expect(list.data).toEqual([]);
  expect(mounted.get('status')?.children).toBe(pl.shop.noMatch);
  act(() => mounted.get(words.filters)!.onPress!());
  return { draw, state, onChange };
}

const lower = words.price + ' ' + words.min;
const upper = words.price + ' ' + words.max;
function adjust(actionName: string) {
  act(() => mounted.get(lower)!.onAccessibilityAction!({ nativeEvent: { actionName } }));
}

it('keeps a crossed lower price local and discards it on Back even if Apply fires immediately', () => {
  const { draw, onChange } = catalog();
  adjust('increment');
  expect(mounted.get('alert')?.children).toBeDefined();
  expect(mounted.get(lower)?.accessibilityValue).toEqual({
    min: 100,
    now: 200,
    max: 200,
    text: '2 zł',
  });
  expect(mounted.get(upper)?.accessibilityValue?.min).toBe(200);
  const apply = mounted.get(words.apply)!.onPress!;
  act(() => {
    mounted.get(pl.salon.back)!.onPress!();
    apply();
  });
  expect(onChange).not.toHaveBeenCalled();
  draw(offerRows(oil));
  expect(list.numColumns).toBe(1);
  expect(list.data[0]?.offers).toEqual([first]);
  act(() => mounted.get(words.filters)!.onPress!());
  expect(mounted.get(lower)?.accessibilityValue?.now).toBe(150);
  expect(mounted.has('alert')).toBe(false);
});

it('drops both price limits when late stock changes currency during editing', () => {
  const { draw, state, onChange } = catalog();
  adjust('increment');
  expect(mounted.has('alert')).toBe(true);
  draw(
    offerRows({
      ...oil,
      offers: oil.offers.map((o) => ({ ...o, currency: 'EUR', available: false })),
    }),
  );
  expect(mounted.has('alert')).toBe(false);
  expect(mounted.get(lower)?.accessibilityValue?.now).toBe(200);
  expect(mounted.get(upper)?.accessibilityValue?.now).toBe(400);
  const apply = mounted.get(words.apply)!.onPress!;
  act(() => {
    apply();
    apply();
  });
  expect(onChange.mock.calls).toEqual([
    [
      {
        ...state,
        all: true,
        priceBounds: { min: 200, max: 400, currency: 'EUR' },
        filters: { ...initialCatalog.filters, available: true },
      },
    ],
  ]);
});

function product(
  directory: (query: unknown, options: { signal: AbortSignal }) => Promise<unknown>,
) {
  const api = { directory } as unknown as ClientApi;
  const onAdd = jest.fn();
  function draw(offers: ShopOffer[]) {
    act(() =>
      root.render(
        h(MarketProduct, {
          ...common,
          api,
          product: { ...oil, offers },
          initialOfferId: first.productId,
          saved: false,
          onAdd,
          onOpenSalon: jest.fn(),
          onDelivery: jest.fn(),
        }),
      ),
    );
  }
  return { draw, onAdd };
}

it('ignores late distances after stock sells out and only offers pickup for the restocked salon', async () => {
  const late = Promise.withResolvers<{ items: { slug: string; distanceKm: number }[] }>();
  const directory = jest.fn((_query: unknown, _options: { signal: AbortSignal }) => late.promise);
  const { draw, onAdd } = product(directory);
  draw(oil.offers);
  expect(mounted.has(cartText.pl.pickup)).toBe(true);
  await act(async () => {
    mounted.get(words.nearest)!.onPress!();
  });
  expect(directory).toHaveBeenCalledTimes(2);
  const sold = { ...first, available: false };
  draw([sold]);
  expect(mounted.get('status')?.children).toBe(pl.shop.soldOut);
  expect(mounted.has(cartText.pl.pickup)).toBe(false);
  for (const [, options] of directory.mock.calls) expect(options.signal.aborted).toBe(true);
  await act(async () => late.resolve({ items: [{ slug: 'a', distanceKm: 1 }] }));
  expect(mounted.get('status')?.children).toBe(pl.shop.soldOut);
  expect(mounted.has(cartText.pl.pickup)).toBe(false);
  draw([second]);
  act(() => mounted.get(cartText.pl.pickup)!.onPress!());
  expect(onAdd.mock.calls).toEqual([[second]]);
});

it('retries failed distance reads and cancels both pending salon requests on leaving', async () => {
  const late = Promise.withResolvers<{ items: [] }>();
  const directory = jest
    .fn((_query: unknown, _options: { signal: AbortSignal }) => late.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'));
  const { draw, onAdd } = product(directory);
  draw(oil.offers);
  await act(async () => {
    mounted.get(words.nearest)!.onPress!();
  });
  expect(mounted.get('status')?.children).toBe(words.noDistance);
  await act(async () => {
    mounted.get(words.nearest)!.onPress!();
  });
  expect(mounted.has('status')).toBe(false);
  expect(directory).toHaveBeenCalledTimes(4);
  const signals = directory.mock.calls.slice(2).map(([, options]) => options.signal);
  expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
  act(() => root.render(null));
  expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  await act(async () => late.resolve({ items: [] }));
  expect(onAdd).not.toHaveBeenCalled();
});
