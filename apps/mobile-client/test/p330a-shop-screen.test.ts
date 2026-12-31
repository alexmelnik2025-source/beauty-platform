import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi, ClientAppointmentList, ShopOffer } from '../src/api';
import { pl } from '../src/locales/pl';
import { recentReads } from '../src/shop';
import { ProductView, ShopScreen } from '../src/screens/ShopScreen';

const retry = vi.fn();
const catalog = vi.fn();
const button = vi.fn();
const text = vi.fn();
const view = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children, style }: { children: ReactNode; style: unknown }) => {
    view(style);
    return children;
  },
  ActivityIndicator: () => null,
  Text: (props: unknown) => text(props),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: unknown) => button(props),
  Heading: () => null,
  ErrorText: () => null,
  Card: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/clientMarket', async () => ({
  ClientMarketContext: (await import('react')).createContext(null),
}));
vi.mock('../src/screens/MarketAddress', () => ({}));
vi.mock('../src/screens/market/ProductCard', () => ({}));
vi.mock('../src/screens/market/Variants', () => ({ Sizes: () => null }));
vi.mock('../src/screens/market/OldPrice', () => ({ OldPrice: () => null }));
vi.mock('../src/screens/market/MarketCard', () => ({}));
vi.mock('../src/screens/market/useMarketStock', () => ({
  useMarketStock: () => ({ rows: [], busy: false, retry }),
}));
vi.mock('../src/screens/MarketOrders', () => ({ useMarketOrders: () => ({ rows: [] }) }));
vi.mock('../src/screens/CartPickup', () => ({}));
vi.mock('../src/screens/market/BasketParts', () => ({}));
vi.mock('../src/screens/market/useSharedBasket', () => ({ useSharedBasket: () => undefined }));
vi.mock('../src/screens/market/MarketCatalog', () => ({
  initialCatalog: {},
  MarketCatalog: (props: unknown) => catalog(props),
}));
vi.mock('../src/screens/market/MarketProduct', () => ({}));
vi.mock('../src/screens/market/useSavedProducts', () => ({
  useSavedProducts: () => ({ ids: [] }),
}));
vi.mock('../src/screens/ShippingCheckout', () => ({}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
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
  vi.unstubAllGlobals();
});

function shop(signedIn = false) {
  const salon = vi.fn().mockResolvedValue({});
  const appointments = vi.fn().mockResolvedValue({ items: [] });
  const reserveProduct = vi.fn();
  const api = {
    salon,
    appointments,
    reserveProduct,
    visitProducts: async () => ({ reservations: [] }),
  } as unknown as ClientApi;
  const onSoldOut = vi.fn();
  const visitReads = recentReads<ClientAppointmentList>();
  async function show(slug?: string) {
    text.mockClear();
    button.mockClear();
    const offers = slug
      ? [
          {
            salon: { slug, name: slug },
            productId: 'p',
            available: true,
            currency: 'PLN',
            priceGrosze: 100,
          } as ShopOffer,
        ]
      : [];
    await act(async () =>
      root.render(
        createElement(ProductView, {
          product: {
            id: 'p',
            name: 'Serum',
            description: null,
            brand: null,
            photoId: null,
            offers,
          },
          api,
          signedIn,
          t: pl,
          locale: 'pl',
          visitReads,
          onSoldOut,
          onBack: vi.fn(),
          onBookWith: vi.fn(),
          onOrdered: vi.fn(),
        }),
      ),
    );
  }
  return { show, salon, appointments, reserveProduct, onSoldOut };
}

it('announces empty offers and skips visit and address reads', async () => {
  const { show, salon, appointments } = shop(true);
  await show();
  expect(text).toHaveBeenCalledWith(
    expect.objectContaining({ role: 'status', children: pl.shop.soldOut }),
  );
  expect(salon).not.toHaveBeenCalled();
  expect(appointments).not.toHaveBeenCalled();
  expect(button).toHaveBeenCalledTimes(1);
});

it('does not carry an address across salons or accept a late lookup', async () => {
  const { show, salon } = shop();
  let finish!: (value: unknown) => void;
  salon.mockResolvedValueOnce({ city: 'Warszawa' }).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await show('A');
  expect(text).toHaveBeenCalledWith(expect.objectContaining({ children: 'Warszawa' }));
  await show('B');
  expect(text).not.toHaveBeenCalledWith(expect.objectContaining({ children: 'Warszawa' }));
  await show('C');
  await act(async () => finish({ city: 'Kraków' }));
  expect(text).not.toHaveBeenCalledWith(expect.objectContaining({ children: 'Kraków' }));
});

it('offers a fresh retry for an incomplete visit list', async () => {
  const { show, appointments } = shop(true);
  appointments.mockResolvedValueOnce({});
  await show('A');
  const retry = button.mock.calls.find(([p]) => p.label === pl.retry)?.[0];
  expect(retry).toBeDefined();
  await act(async () => retry.onPress());
  expect(appointments).toHaveBeenCalledTimes(2);
  expect(button).toHaveBeenCalledWith(
    expect.objectContaining({ a11yLabel: pl.shop.bookAndPickUp + ': A' }),
  );
});

it('reserves once and ignores a late sellout after switching salons', async () => {
  const { show, appointments, reserveProduct, onSoldOut } = shop(true);
  appointments.mockResolvedValue({
    items: [
      {
        id: 'v',
        salon: { slug: 'A' },
        status: 'confirmed',
        start: '2099-01-02T10:00:00Z',
        timezone: 'Europe/Warsaw',
      },
    ],
  });
  let finish!: (value: unknown) => void;
  reserveProduct.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await show('A');
  const reserve = button.mock.lastCall![0];
  expect(reserve.a11yLabel).toContain('Serum: A');
  await act(async () => {
    reserve.onPress();
    reserve.onPress();
  });
  expect(reserveProduct).toHaveBeenCalledTimes(1);
  await show('B');
  await act(async () => finish({ available: [{ id: 'p', available: false }] }));
  expect(onSoldOut).not.toHaveBeenCalled();
});

it('retries an empty salon catalogue only on return', async () => {
  const api = {} as ClientApi;
  const show = async (active: boolean) =>
    act(async () =>
      root.render(
        createElement(ShopScreen, {
          api,
          active,
          routeKey: 1,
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
  await show(true);
  expect(catalog).toHaveBeenCalledWith(
    expect.objectContaining({ channel: 'salon', items: [], busy: false }),
  );
  await show(false);
  expect(retry).not.toHaveBeenCalled();
  await show(true);
  await show(true);
  expect(retry).toHaveBeenCalledTimes(1);
});

it('allows wrapping and keeps the full accessible name at 320px and 200% text', async () => {
  const name = 'Salon fryzjerski przy Starym Rynku';
  await shop().show(name);
  expect(view).toHaveBeenCalledWith(expect.objectContaining({ flexWrap: 'wrap' }));
  const label = text.mock.calls.find(([p]) => p.children === name)?.[0];
  expect(label).toBeDefined();
  expect(label.numberOfLines).toBeUndefined();
  expect(label.allowFontScaling).not.toBe(false);
  expect(button).toHaveBeenCalledWith(
    expect.objectContaining({ a11yLabel: pl.shop.bookAndPickUp + ': ' + name }),
  );
});
