import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShopScreen } from '../src/screens/ShopScreen';
import { marketText } from '../src/shop';

// Track mounted controls, including memoized cards, across asynchronous updates.
type Props = {
  children?: ReactNode;
  accessibilityLabel?: string;
  label?: string;
  onPress?: () => void;
  role?: string;
  numberOfLines?: number;
  style?: { width?: number };
};
const mounted = new Set<Props>();
function Control(props: Props) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
const cart = vi.fn();
const list = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: (props: Props) => Control(props),
  ScrollView: ({ children }: Props) => children,
  Text: (props: Props) => {
    Control(props);
    return null;
  },
  TextInput: () => null,
  ActivityIndicator: (props: Props) => Control(props),
  FlatList: (props: { ListHeaderComponent: ReactNode }) => {
    list(props);
    return props.ListHeaderComponent;
  },
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Pressable: (props: Props) => Control(props),
  Button: (props: Props) => Control(props),
  Chip: (props: Props) => Control(props),
  MarketRootMark: () => null,
  ErrorText: () => null,
}));
vi.mock('../src/clientMarket', async () => ({
  ClientMarketContext: (await import('react')).createContext(null),
  useMarketPrice: () => () => '10 zł',
}));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/MarketFilters', () => ({
  MarketFilters: ({ children }: Props) => children,
}));
vi.mock('../src/screens/market/FilterScreen', () => ({}));
vi.mock('../src/screens/market/MarketProduct', () => ({}));
vi.mock('../src/screens/market/MarketCard', () => ({}));
vi.mock('../src/screens/MarketOrders', () => ({ useMarketOrders: () => ({ rows: [] }) }));
vi.mock('../src/screens/CartPickup', () => ({
  sharedOffer: () => undefined,
  CartPickup: (props: unknown) => cart(props),
}));
vi.mock('../src/screens/market/BasketParts', () => ({}));
vi.mock('../src/screens/market/useSharedBasket', () => ({ useSharedBasket: () => undefined }));
vi.mock('../src/screens/market/useSavedProducts', () => ({
  useSavedProducts: () => ({ ids: [] }),
}));
vi.mock('../src/screens/ShippingCheckout', () => ({}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const name = 'Odżywka do włosów suchych i zniszczonych';
const stock = (...names: string[]) => ({
  page: 1,
  pageSize: 24,
  total: names.length,
  products: names.map((name, i) => ({
    id: 'card-' + i,
    name,
    category: 'other',
    offers: [
      {
        productId: String(i),
        marketOfferId: 'offer-' + i,
        salon: { slug: 'studio', name: 'Studio', city: '', addressLine: '' },
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        available: true,
        priceGrosze: 1000,
      },
    ],
  })),
});
const readShop = vi.fn();
const api = { shop: readShop } as unknown as ClientApi;
async function show(routeKey = 1) {
  await act(async () =>
    root.render(
      createElement(ShopScreen, {
        api,
        routeKey,
        active: true,
        signedIn: false,
        locale: 'pl',
        t: pl,
        onBack: vi.fn(),
        onSignedIn: vi.fn(),
        onSessionEnded: vi.fn(),
        onOpenSalon: vi.fn(),
        onBookWith: vi.fn(),
      }),
    ),
  );
  await flushRead();
}
async function flushRead() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
const findText = (value: string) => [...mounted].find((p) => p.children === value);
const control = (label: string) =>
  [...mounted].find((p) => (p.accessibilityLabel ?? p.label) === label);
async function press(label: string) {
  const button = control(label);
  expect(button?.onPress).toBeTypeOf('function');
  await act(async () => button!.onPress!());
}

it('announces an empty shop only once the server responds', async () => {
  let finish!: (value: ReturnType<typeof stock>) => void;
  readShop.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show();
  expect(control(pl.shop.title)?.role).toBe('progressbar');
  expect(findText(pl.shop.empty)).toBeUndefined();
  await act(async () => finish(stock()));
  expect(findText(pl.shop.empty)).toMatchObject({ role: 'status', 'aria-live': 'polite' });
  expect(control(pl.shop.title)).toBeUndefined();
  expect(control(pl.retry)).toBeUndefined();
});

it('retries the failed read and replaces the retry control with products', async () => {
  readShop.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(stock(name));
  await show();
  expect(findText(pl.shop.empty)).toBeUndefined();
  await press(pl.retry);
  await flushRead();
  expect(readShop).toHaveBeenCalledTimes(2);
  expect(readShop).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 1 }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(control(pl.retry)).toBeUndefined();
  expect(findText(name)).toBeDefined();
});

it('aborts the old route and ignores its late stock after reopening the shop', async () => {
  let finish!: (value: ReturnType<typeof stock>) => void;
  readShop
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(stock(name));
  await show();
  const signal = readShop.mock.calls[0]![1].signal;
  expect(signal.aborted).toBe(false);
  await show(2);
  expect(signal.aborted).toBe(true);
  expect(findText(name)).toBeDefined();
  await act(async () => finish(stock('Serum')));
  expect(findText('Serum')).toBeUndefined();
  expect(findText(name)).toBeDefined();
});

it('removes only the sold-out item from the cart and announces it on its card', async () => {
  readShop.mockResolvedValueOnce(stock(name, 'Serum'));
  await show();
  const labels = marketText.pl;
  const add = labels.add + ': ' + name + ', Studio';
  await press(add);
  await press(labels.add + ': Serum, Studio');
  await press(labels.cart + ', 2');
  const sheet = () => cart.mock.lastCall![0];
  await act(async () => sheet().onSoldOut('0'));
  expect([...sheet().basket]).toEqual([['1', 1]]);
  expect(sheet().items.map((item: { id: string }) => item.id)).toEqual(['1']);
  await act(async () => sheet().onClose());
  expect(control(labels.cart + ', 1')).toBeDefined();
  expect(control(add)).toBeUndefined();
  expect(control(labels.remove + ': ' + name + ', Studio')).toBeUndefined();
  expect(control(name + ', 10 zł, ' + pl.shop.soldOut)).toBeDefined();
  expect(control(labels.remove + ': Serum, Studio')).toBeDefined();
});

it('uses one column and keeps long product names readable at 320px and 200% text', async () => {
  readShop.mockResolvedValueOnce(stock(name, 'Serum'));
  await show();
  expect(list.mock.lastCall![0].numColumns).toBe(1);
  expect([...mounted].filter((p) => p.style?.width === 288)).toHaveLength(2);
  expect(findText(name)).toBeDefined();
  expect(findText(name)?.numberOfLines).toBeUndefined();
  expect(control(marketText.pl.add + ': ' + name + ', Studio')).toBeDefined();
});
