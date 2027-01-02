import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi, ShopProduct } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShopScreen } from '../src/screens/ShopScreen';
import { marketWords } from '../src/screens/marketWords';
import { marketText } from '../src/shop';

// Track mounted controls, including memoized cards, across asynchronous updates.
type Props = {
  children?: ReactNode;
  accessibilityLabel?: string;
  label?: string;
  onPress?: () => void;
  accessible?: boolean;
  numberOfLines?: number;
  a11yLabel?: string;
  allowFontScaling?: boolean;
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
const image = vi.fn(() => null);
vi.mock('react-native', () => ({
  Image: () => image(),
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
    return props.ListHeaderComponent;
  },
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  Heading: (props: Props) => {
    Control(props);
    return null;
  },
  colors: {},
  useProductSurface: () => ({}),
  Pressable: (props: Props) => Control(props),
  Button: (props: Props) => Control(props),
  Chip: (props: Props) => Control(props),
  MarketRootMark: () => null,
  ErrorText: () => null,
}));
vi.mock('../src/clientLocation', () => ({ clientLocation: async () => null }));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/MarketFilters', () => ({
  MarketFilters: ({ children }: Props) => children,
}));
vi.mock('../src/screens/market/FilterScreen', () => ({}));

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

const name = 'Odżywka do włosów suchych i zniszczonych ' + 'IntenseRepair'.repeat(8);
const salon = 'Studio ' + 'Pielęgnacji'.repeat(6);
const product: ShopProduct = {
  id: 'card',
  name,
  category: 'other',
  brand: null,
  photoId: null,
  description: null,
  ean: null,
  fromPriceGrosze: 0,
  offers: [
    {
      productId: 'free',
      marketOfferId: 'offer',
      salon: { slug: 'studio', name: salon, city: 'Warszawa', addressLine: 'Polna 2' },
      currency: 'PLN',
      fulfillment: ['pickup_at_salon'],
      available: true,
      priceGrosze: 0,
    },
  ],
};
const shopProduct = vi.fn();
const api = {
  shopProduct,
  shop: async () => ({
    page: 1,
    pageSize: 24,
    total: 2,
    products: [
      product,
      {
        ...product,
        id: 'second',
        name: 'Serum',
        offers: [{ ...product.offers[0], productId: 'other', marketOfferId: 'other-offer' }],
      },
    ],
  }),
} as unknown as ClientApi;
async function show() {
  await act(async () =>
    root.render(
      createElement(ShopScreen, {
        api,
        routeKey: 1,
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
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
const findText = (value: string) => [...mounted].find((p) => p.children === value);
const control = (label: string) =>
  [...mounted].find((p) => (p.accessibilityLabel ?? p.a11yLabel ?? p.label) === label);
async function press(label: string) {
  const button = control(label);
  expect(button?.onPress).toBeTypeOf('function');
  await act(async () => button!.onPress!());
}

const openLabel = name + ', 0 zł, Odbiór w ' + salon;
const addLabel = marketWords.pl.add + ' · 0 zł';

it('keeps a free item identifiable from the 320px rail at 200% text through pickup', async () => {
  shopProduct.mockResolvedValueOnce(product);
  await show();
  const title = findText(name);
  expect(title).toBeDefined();
  expect(title?.numberOfLines).toBeUndefined();
  expect(title?.allowFontScaling).not.toBe(false);
  expect(findText('0 zł')).toBeDefined();
  expect(control(marketText.pl.add + ': ' + name + ', ' + salon)).toBeDefined();
  expect(control(marketWords.pl.save + ': ' + name)).toBeDefined();
  await press(openLabel);
  expect(shopProduct).toHaveBeenCalledWith(
    product.id,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(control(salon)).toBeDefined();
  expect([...mounted].filter((p) => p.children === name)).toHaveLength(2);
  expect([...mounted].filter((p) => p.accessible === false)).toHaveLength(3);
  expect(image).not.toHaveBeenCalled();
  await press(addLabel);
  expect([...cart.mock.lastCall![0].basket]).toEqual([['free', 1]]);
  expect(cart.mock.lastCall![0].items).toMatchObject([{ name, offers: [{ priceGrosze: 0 }] }]);
});

it('does not use the free listing when the detail price is missing and accepts zero on retry', async () => {
  shopProduct
    .mockResolvedValueOnce({ ...product, offers: [{ ...product.offers[0], priceGrosze: null }] })
    .mockResolvedValueOnce(product);
  await show();
  await press(openLabel);
  expect(control(addLabel)).toBeUndefined();
  await press(pl.retry);
  expect(control(pl.retry)).toBeUndefined();
  expect(control(addLabel)).toBeDefined();
  expect(shopProduct).toHaveBeenCalledTimes(2);
});

it('discards a late price change after returning to the free listing', async () => {
  let finish!: (value: ShopProduct) => void;
  shopProduct.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show();
  await press(openLabel);
  const signal = shopProduct.mock.calls[0]![1].signal;
  expect(control(pl.loading)).toBeDefined();
  await press(pl.shop.backToShop);
  expect(signal.aborted).toBe(true);
  await act(async () =>
    finish({
      ...product,
      fromPriceGrosze: 900,
      offers: [{ ...product.offers[0]!, priceGrosze: 900 }],
    }),
  );
  expect(control(openLabel)).toBeDefined();
  expect(findText('9 zł')).toBeUndefined();
});
