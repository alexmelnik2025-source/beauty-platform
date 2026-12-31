import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ActivityIndicator, Text } from 'react-native';
import { ApiError, ClientApi, type MarketProfile } from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { basketWords } from '../src/locales/basketWords';
import { addressWords } from '../src/locales/marketAddress';
import { CartPickup } from '../src/screens/CartPickup';
import { salonRow } from '../src/screens/market/marketStock';
import { updateBasketRows, type BasketRow } from '../src/screens/market/basketStock';
import * as pickup from '../src/screens/pickupOrder';
import { cartText, marketText, type Basket } from '../src/shop';
import { Button, Chip, ErrorText, Pressable } from '../src/ui';

jest.mock('react-native', () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: container,
    Modal: container,
    KeyboardAvoidingView: container,
    ScrollView: container,
    ActivityIndicator: jest.fn(() => null),
    Text: jest.fn(() => null),
  };
});
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: jest.fn(({ children }: { children: ReactNode }) => children),
  Button: jest.fn(() => null),
  Chip: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/screens/market/MarketProduct', () => ({ Address: () => null }));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/MarketOrders', () => ({}));
jest.mock('../src/screens/ShippingCheckout', () => ({}));
jest.mock('../src/screens/SignInScreen', () => ({}));

const t = DICTIONARIES.pl;
const words = basketParts.pl;
const salon = { slug: 'studio', name: 'Studio', city: '', addressLine: '' };
const shop: Awaited<ReturnType<ClientApi['salonProducts']>> = {
  currency: 'PLN',
  fulfillment: ['pickup_at_salon'],
  products: [
    {
      id: 'oil',
      name: 'Olejek',
      brand: null,
      category: null,
      description: null,
      photoId: null,
      catalogProductId: null,
      priceGrosze: 2500,
      available: true,
    },
  ],
};
const profile: MarketProfile = {
  selection: { country: 'PL', address: null },
  countries: [
    {
      country: 'PL',
      currency: 'PLN',
      name: 'Polska',
      currencyPrecision: 2,
      defaultLanguage: 'pl',
      phonePrefix: '+48',
      localPhonePattern: '',
      postalCodePattern: '',
      addressFields: ['street', 'postalCode', 'city'],
    },
  ],
};
const pickupAt = '2030-01-02T10:00:00Z';
const when = [words.when, words.choose, salon.name].join(', ');
const remove = marketText.pl.remove + ': Olejek, Studio';

let root: Root;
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
afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function cart() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const country = jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  const stock = jest.spyOn(api, 'salonProducts').mockResolvedValue(shop);
  const order = jest
    .spyOn(pickup, 'orderPickup')
    .mockRejectedValue(new ApiError(409, '', 'OUT_OF_STOCK'));
  jest.spyOn(pickup, 'pickupSchedule').mockResolvedValue({
    timezone: 'UTC',
    days: [{ date: '2030-01-02', slots: [{ time: '10:00', pickupAt }] }],
  });
  const onSoldOut = jest.fn();
  const onOrder = jest.fn();
  const sessionEnded = jest.fn();
  function Screen() {
    const market = useClientMarket(api, true, sessionEnded);
    const [basket, onChange] = useState<Basket>(new Map([['oil', 1]]));
    const [items, setItems] = useState<BasketRow[]>([
      salonRow(salon, shop, shop.products[0]!, 'PL'),
    ]);
    return createElement(
      ClientMarketContext,
      { value: market },
      createElement(CartPickup, {
        api,
        items,
        basket,
        onChange,
        signedIn: true,
        locale: 'pl',
        t,
        onSoldOut,
        onOrder,
        onClose: jest.fn(),
        onOpen: jest.fn(),
        onFresh: (fresh) => setItems((rows) => updateBasketRows(rows, fresh, basket)),
      }),
    );
  }
  return {
    country,
    stock,
    order,
    onSoldOut,
    onOrder,
    show: async () => act(async () => root.render(createElement(Screen))),
  };
}

function control(label: string) {
  return jest
    .mocked(Pressable)
    .mock.calls.map(([props]) => props)
    .reverse()
    .find((p) => p.accessibilityLabel === label);
}
async function chooseTime() {
  await act(async () => control(when)!.onPress!(null!));
  const day = jest.mocked(Chip).mock.lastCall![0];
  await act(async () => day.onPress());
  const slot = jest.mocked(Chip).mock.lastCall![0];
  expect(slot.label).toBe('10:00');
  await act(async () => slot.onPress());
}

it('keeps the last item removable while the country loads and ignores its late response after leaving', async () => {
  const { country, stock, show } = cart();
  let resolve!: (p: MarketProfile) => void;
  country.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await show();
  expect(jest.mocked(ActivityIndicator).mock.lastCall![0].accessibilityLabel).toBe(t.loading);
  const button = jest.mocked(Button).mock.lastCall![0];
  expect(button.a11yLabel).toBe(remove);
  const signal = country.mock.calls[0]![0];
  expect(stock).not.toHaveBeenCalled();
  expect(control(when)).toBeUndefined();
  jest.clearAllMocks();
  await act(async () => button.onPress());
  expect(jest.mocked(Text).mock.calls.map(([p]) => p)).toContainEqual(
    expect.objectContaining({ role: 'status', children: marketText.pl.empty }),
  );
  expect(ActivityIndicator).not.toHaveBeenCalled();
  expect(control(when)).toBeUndefined();
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await act(async () => resolve(profile));
  expect(stock).not.toHaveBeenCalled();
});

it('waits for the country before judging availability and resumes pickup after retry', async () => {
  const { country, stock, show } = cart();
  country.mockRejectedValueOnce(new Error('offline'));
  await show();
  expect(jest.mocked(ErrorText).mock.calls.map(([p]) => p.children)).toEqual([
    basketWords.pl.countryFailed,
  ]);
  expect(control(when)).toBeUndefined();
  expect(stock).not.toHaveBeenCalled();
  const retry = jest.mocked(Button).mock.calls.find(([p]) => p.label === t.retry)![0];
  await act(async () => retry.onPress());
  expect(country).toHaveBeenCalledTimes(2);
  expect(stock).toHaveBeenCalledWith('studio', expect.any(AbortSignal), 'PL');
  expect(control(when)?.disabled).toBe(false);
  expect(jest.mocked(ErrorText).mock.calls.map(([p]) => p.children)).not.toContain(
    addressWords.pl.unavailableItems,
  );
});

it('blocks pickup even with a chosen time when the salon no longer lists the item', async () => {
  const { stock, order, show } = cart();
  stock.mockResolvedValue({ ...shop, products: [] });
  await show();
  await chooseTime();
  expect(jest.mocked(Text).mock.calls.some(([p]) => p.children === t.shop.soldOut)).toBe(true);
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(basketWords.pl.soldOut);
  expect(control(words.order)?.accessibilityState?.disabled).toBe(true);
  expect(control(remove)?.disabled).toBe(false);
  expect(order).not.toHaveBeenCalled();
});

it('locks two immediate taps through the stock check and reports a single sellout from checkout', async () => {
  const { stock, order, onSoldOut, onOrder, show } = cart();
  await show();
  await chooseTime();
  const submit = control(words.order)!;
  expect(submit.disabled).toBe(false);
  let resolve!: (value: typeof shop) => void;
  stock.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await act(async () => {
    submit.onPress!(null!);
    submit.onPress!(null!);
  });
  expect(stock).toHaveBeenCalledTimes(2);
  expect(control(cartText.pl.close)?.disabled).toBe(true);
  expect(control(words.order)?.accessibilityState).toMatchObject({ busy: true, disabled: true });
  expect(order).not.toHaveBeenCalled();
  await act(async () => resolve(shop));
  expect(order).toHaveBeenCalledTimes(1);
  expect(order.mock.calls[0]![1]).toMatchObject({
    pickupAt,
    items: [{ productId: 'oil', quantity: 1 }],
  });
  expect(onSoldOut).toHaveBeenCalledTimes(1);
  expect(onSoldOut).toHaveBeenCalledWith('oil');
  expect(onOrder).not.toHaveBeenCalled();
  expect(control(cartText.pl.close)?.disabled).toBe(false);
});
