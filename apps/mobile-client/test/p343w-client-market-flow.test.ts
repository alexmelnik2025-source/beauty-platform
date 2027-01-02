import { basketWords } from '../src/locales/basketWords';
import { marketPrice } from '../src/shop';
import { act, createElement, isValidElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { visitCopy } from '../src/locales/visitCopy';
import { ShopScreen } from '../src/screens/ShopScreen';
import { marketWords } from '../src/screens/marketWords';
import { orderWords } from '../src/screens/orderWords';
import { guestOrders, loadGuestBasket } from '../src/screens/market/guestMarket';
import { invalidateOrders } from '../src/screens/pickupOrder';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
};
const controls = new Set<Control>();
// Keep only mounted controls so the previous screen cannot satisfy a status assertion.
function useControl(props: Control) {
  useEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
}
function Control(props: Control) {
  useControl(props);
  return null;
}
function View(props: Control) {
  useControl(props);
  return props.children;
}
function wrap({ children }: Control) {
  return children;
}

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Keyboard: { addListener: () => ({ remove: vi.fn() }) },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  View,
  ScrollView: wrap,
  Modal: wrap,
  KeyboardAvoidingView: wrap,
  Text: Control,
  ActivityIndicator: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Card: wrap,
  Button: Control,
  Chip: Control,
  Pressable: Control,
  FieldInput: Control,
  Heading: Control,
  ErrorText: Control,
}));
vi.mock('../src/KeyboardSafe', () => ({ KeyboardSafe: wrap }));
vi.mock('../src/config', () => ({ API_URL: '' }));
const secure = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    secure.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    secure.delete(key);
  },
}));
vi.mock(
  '../src/screens/market/guestStorage',
  () => import('../src/screens/market/guestStorage.native'),
);
vi.mock('../src/clientLocation', () => ({ clientLocation: async () => null }));
vi.mock('../src/QrView', () => ({ QrView: () => null }));
vi.mock('../src/screens/SignInScreen', () => ({}));
vi.mock('../src/screens/market/MarketCatalog', () => ({
  initialCatalog: {},
  MarketCatalog: () => null,
}));
vi.mock('../src/screens/market/useMarketStock', () => ({
  useMarketStock: () => ({ rows: [], refreshCard: vi.fn() }),
}));
vi.mock('../src/screens/market/useSavedProducts', () => ({
  useSavedProducts: () => ({ ids: [] }),
}));

const t = DICTIONARIES.pl;
const words = basketParts.pl;
const email = 'anna@example.test';
const pickupAt = '2030-01-03T11:00:00Z';
const address = { street: 'Nowa 4', postalCode: '00-001', city: 'Warszawa' };
const product: ShopProduct = {
  id: 'serum',
  name: 'Serum',
  brand: null,
  category: 'skin_care',
  fromPriceGrosze: 2500,
  photoId: null,
  ean: null,
  description: null,
  offers: [
    {
      productId: 'sku',
      marketOfferId: 'published',
      available: true,
      currency: 'PLN',
      priceGrosze: 2500,
      shippingPriceGrosze: 500,
      fulfillment: ['pickup_at_salon', 'shipping'],
      salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
    },
  ],
};

let root: Root;
beforeEach(() => {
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
  invalidateOrders();
  await Promise.all([loadGuestBasket(), guestOrders.load()]);
  secure.clear();
  vi.unstubAllGlobals();
});

function label(p: Control) {
  const child = isValidElement<Control>(p.children) ? p.children.props.children : p.children;
  return p.label ?? p.accessibilityLabel ?? (typeof child === 'string' ? child : '');
}
function button(name: string) {
  const found = [...controls].find((p) => p.onPress && label(p).startsWith(name));
  expect(found, name).toBeDefined();
  return found!;
}
async function press(name: string) {
  const p = button(name);
  expect(p.disabled).toBeFalsy();
  await act(async () => {
    p.onPress!();
  });
}
function enter(name: string, value: string) {
  const field = [...controls].find((p) => p.onChangeText && label(p) === name);
  expect(field, name).toBeDefined();
  act(() => field!.onChangeText!(value));
}

async function renderShop(api: ClientApi, personId?: string) {
  await act(async () =>
    root.render(
      createElement(ShopScreen, {
        api,
        initialCardId: product.id,
        routeKey: 1,
        active: true,
        signedIn: !!personId,
        personId,
        locale: 'pl',
        t,
        onBack: vi.fn(),
        onSignedIn: vi.fn(),
        onSessionEnded: vi.fn(),
        onOpenSalon: vi.fn(),
        onBookWith: vi.fn(),
      }),
    ),
  );
}

async function checkout(courier: boolean) {
  const order = {
    id: 'abc12345',
    status: 'new',
    statusToken: 'guest-status',
    currency: 'PLN',
    items: [{ productId: 'sku', name: 'Serum', quantity: 1, unitPriceGrosze: 2500 }],
    totalGrosze: courier ? 3000 : 2500,
    ...(courier
      ? address
      : { pickupAt, pickupTimezone: 'Europe/Warsaw', paymentMethod: 'at_salon' }),
  };
  const shop = '/v1/public/locations/studio/shop/';
  const post = vi.fn();
  const stock = vi.fn(async () => Response.json(product));
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/v1/public/shop/products/serum') return stock();
    if (url === shop + 'orders/code') return Response.json({});
    if (url === shop + 'pickups' && init.method !== 'POST')
      return Response.json({
        timezone: 'Europe/Warsaw',
        days: [{ date: '2030-01-03', slots: [{ time: '12:00', pickupAt }] }],
      });
    if (init.method === 'POST') {
      post(url, JSON.parse(String(init.body)));
      return Response.json(order);
    }
    if (url === '/v1/public/shop/orders/guest-status') {
      return Response.json({ id: order.id, status: courier ? 'shipped' : 'accepted' });
    }
    throw new Error(url);
  });
  vi.stubGlobal('fetch', fetchMock);
  const api = new ClientApi('', { get: async () => null, set: async () => {} });

  vi.spyOn(api, 'salon').mockResolvedValue(
    product.offers[0]!.salon as Awaited<ReturnType<ClientApi['salon']>>,
  );
  await renderShop(api);
  await press(marketWords.pl.add + ' · ');
  if (courier) {
    await press(marketWords.pl.courier);
    enter(t.book.name, 'Anna');
    enter(t.book.phone, '600100200');
    enter(t.shipping.street, address.street);
    enter(t.shipping.city, address.city);
    enter(t.shipping.postalCode, address.postalCode);
    enter(t.book.email, email);
  } else {
    await press(words.when);
    await press(
      new Intl.DateTimeFormat('pl-PL', {
        timeZone: 'UTC',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(new Date(pickupAt)),
    );
    await press('12:00');
    enter(t.signIn.email, email);
  }
  expect([...controls].map(label)).toContain(marketPrice(courier ? 3000 : 2500, 'PLN', 'pl'));
  await press(t.signIn.sendCode);
  expect(fetchMock).toHaveBeenCalledWith(
    shop + 'orders/code',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ email, locale: 'pl' }) }),
  );
  enter(t.signIn.code, '123456');
  expect(post).not.toHaveBeenCalled();
  return { stock, post, shop, api };
}

it.each([false, true])(
  'places a guest Market order and opens its updated status (courier: %s)',
  async (courier) => {
    const { post, shop } = await checkout(courier);
    await press(words.order);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      shop + (courier ? 'orders' : 'pickups'),
      expect.objectContaining({
        email,
        code: '123456',
        items: [
          { productId: 'published', quantity: 1, ...(courier && { expectedPriceGrosze: 2500 }) },
        ],
        ...(courier ? { ...address, expectedShippingGrosze: 500 } : { pickupAt }),
      }),
    );
    expect([...controls].map(label)).toContain(courier ? t.shipping.new : orderWords.pl.preparing);
    await press(visitCopy.pl.ordersTab);

    const updated = courier ? t.shipping.shipped : orderWords.pl.ready;
    const row = [...controls].find(
      (p) => p.onPress && label(p).startsWith('Studio, ') && label(p).endsWith(updated),
    );
    expect(row).toBeDefined();
    await press(label(row!));
    expect([...controls].map(label)).toContain(updated);
  },
);

it.each([false, true])(
  'blocks checkout if the last piece sells after verification (courier: %s)',
  async (courier) => {
    const { stock, post } = await checkout(courier);
    stock.mockClear().mockImplementation(async () =>
      Response.json({
        ...product,
        offers: product.offers.map((o) => ({ ...o, available: false })),
      }),
    );
    await press(words.order);
    expect(stock).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    expect([...controls].map(label)).toContain(basketWords.pl.soldOut);
    expect(button(words.order).disabled).toBe(true);
  },
);

it('restores a courier choice before sign-in and keeps the offer out of pickup merging', async () => {
  const { api } = await checkout(true);
  await act(async () => root.render(null));
  expect((await loadGuestBasket()).basket.get('sku')).toBe(1);
  expect([...secure.values()].join('')).not.toContain(address.street);
  await renderShop(api);
  await press(marketWords.pl.added + ' · ');
  expect([...controls].map(label)).toContain(marketPrice(3000, 'PLN', 'pl'));
  const merge = vi.spyOn(api, 'mergeBasket');
  vi.spyOn(api, 'marketBasket').mockResolvedValue({
    revision: 1,
    parts: [],
    unavailable: [],
    totalGrosze: 0,
    country: 'PL',
    currency: 'PLN',
    calculation: null,
  });
  vi.spyOn(api, 'clientContact').mockResolvedValue({ name: 'Anna', email, phone: '600100200' });
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  await renderShop(api, 'anna');
  expect(merge).not.toHaveBeenCalled();
  expect([...controls].map(label)).toContain(marketPrice(3000, 'PLN', 'pl'));
  expect((await loadGuestBasket('anna')).basket.get('sku')).toBe(1);
  expect((await loadGuestBasket('other')).basket.size).toBe(0);
  expect((await loadGuestBasket()).basket.size).toBe(0);
  await renderShop(api);
  expect((await loadGuestBasket()).basket.get('sku')).toBe(1);
});

it.each([true, false])(
  'keeps only the receipt after a guest restart (courier: %s)',
  async (courier) => {
    const { api, post } = await checkout(courier);
    await press(words.order);
    await act(async () => root.render(null));
    expect((await loadGuestBasket()).basket.size).toBe(0);
    expect(await guestOrders.load()).toMatchObject([
      { id: 'abc12345', statusToken: 'guest-status' },
    ]);
    await renderShop(api);
    expect((await guestOrders.load())[0]?.status).toBe(courier ? 'shipped' : 'accepted');
    expect(post).toHaveBeenCalledTimes(1);
  },
);
