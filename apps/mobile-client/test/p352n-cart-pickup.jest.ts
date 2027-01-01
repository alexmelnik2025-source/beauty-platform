import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ActivityIndicator, Text } from 'react-native';
import { ApiError, ClientApi, type MarketProfile } from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { pickupWords } from '../src/screens/pickupWords';
import { pickupMoment } from '../src/screens/market/BasketFooter';
import { CartPickup } from '../src/screens/CartPickup';
import { salonRow } from '../src/screens/market/marketStock';
import { updateBasketRows, type BasketRow } from '../src/screens/market/basketStock';
import * as pickup from '../src/screens/pickupOrder';
import { type Basket } from '../src/shop';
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
const selectedTime = [words.pickup, pickupMoment(pickupAt, 'UTC', 'pl'), salon.name].join(', ');
const closed = { date: '2030-01-01', slots: [] };
const first = { date: '2030-01-02', slots: [{ time: '10:00', pickupAt }] };
const second = { date: '2030-01-03', slots: [{ time: '11:30', pickupAt: '2030-01-03T11:30:00Z' }] };
const schedule = { timezone: 'UTC', days: [closed, first, second] };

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
  jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  jest.spyOn(api, 'salonProducts').mockResolvedValue(shop);
  const order = jest
    .spyOn(pickup, 'orderPickup')
    .mockRejectedValue(new ApiError(409, '', 'INVALID_PICKUP_TIME'));
  const load = jest.spyOn(pickup, 'pickupSchedule').mockResolvedValue(schedule);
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
    load,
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
function tap(label: string) {
  const button = control(label)!;
  expect(button.disabled).toBe(false);
  return () => button.onPress!(null!);
}

function chips() {
  return Array.from(
    new Map(jest.mocked(Chip).mock.calls.map(([props]) => [props.label, props])).values(),
  );
}

async function press(action: () => void) {
  jest.mocked(Chip).mockClear();
  jest.mocked(ErrorText).mockClear();
  await act(async () => action());
}

async function chooseFirst() {
  await press(tap(when));
  await press(chips()[0]!.onPress);
  await press(chips().find((c) => c.label === '10:00')!.onPress);
  expect(control(selectedTime)?.accessibilityState?.expanded).toBe(false);
}

it('keeps checkout disabled through an empty calendar, closed salon and failed retry', async () => {
  const { load, show, order } = cart();
  load
    .mockResolvedValueOnce({ timezone: 'UTC', days: [] })
    .mockResolvedValueOnce({ timezone: 'UTC', days: [closed] })
    .mockRejectedValueOnce(new Error('offline'));
  await show();
  expect(load).not.toHaveBeenCalled();
  await press(tap(when));
  for (const state of ['empty', 'closed', 'offline']) {
    expect(chips()).toHaveLength(0);
    expect(control(words.chooseTime)?.accessibilityState?.disabled).toBe(true);
    if (state === 'offline') expect(ErrorText).toHaveBeenCalled();
    else
      expect(jest.mocked(Text).mock.calls.some(([p]) => p.children === pickupWords.pl.empty)).toBe(
        true,
      );
    const retry = jest
      .mocked(Button)
      .mock.calls.map(([p]) => p)
      .reverse()
      .find((p) => p.label === t.retry)!;
    jest.mocked(Text).mockClear();
    jest.mocked(Button).mockClear();
    await press(retry.onPress);
  }
  expect(load).toHaveBeenCalledTimes(4);
  expect(chips()).toHaveLength(2);
  expect(order).not.toHaveBeenCalled();
});

it('clears the previous time on day change and refreshes the rejected day after a double tap', async () => {
  const { show, order, load, onOrder } = cart();
  await show();
  await chooseFirst();
  await press(tap(selectedTime));
  expect(chips().map((c) => c.pressed)).toEqual([true, false, true]);
  await press(chips()[1]!.onPress);
  expect(chips().map((c) => c.pressed)).toEqual([false, true, false]);
  expect(control(when)?.accessibilityState?.expanded).toBe(true);
  expect(control(words.chooseTime)?.disabled).toBe(true);
  const slot = chips()[2]!;
  expect(slot.label).toBe('11:30');
  await press(slot.onPress);
  load.mockResolvedValueOnce({
    timezone: 'UTC',
    days: [first, { ...second, slots: [{ time: '15:00', pickupAt: '2030-01-03T15:00:00Z' }] }],
  });
  const submit = tap(words.order);
  await press(() => {
    submit();
    submit();
  });
  expect(order).toHaveBeenCalledTimes(1);
  expect(order.mock.calls[0]![1].pickupAt).toBe(second.slots[0]!.pickupAt);
  expect(onOrder).not.toHaveBeenCalled();
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(pickupWords.pl.expired);
  expect(control(words.chooseTime)?.disabled).toBe(true);
  expect(chips().at(-1)).toMatchObject({ label: '15:00', pressed: false });
});

it('ignores a late empty calendar from a collapsed picker but clears a genuinely expired slot', async () => {
  const { show, load } = cart();
  await show();
  await chooseFirst();
  let resolve!: (value: pickup.Schedule) => void;
  load.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await press(tap(selectedTime));
  expect(jest.mocked(ActivityIndicator).mock.lastCall![0].accessibilityLabel).toBe(
    pickupWords.pl.day,
  );
  const signal = load.mock.calls[1]![1];
  await press(tap(selectedTime));
  expect(signal.aborted).toBe(true);
  await press(tap(selectedTime));
  await press(() => resolve({ timezone: 'UTC', days: [] }));
  expect(ErrorText).not.toHaveBeenCalled();
  expect(control(words.order)?.disabled).toBe(false);
  await press(tap(selectedTime));
  load.mockResolvedValueOnce({ timezone: 'UTC', days: [second] });
  await press(tap(selectedTime));
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(pickupWords.pl.expired);
  expect(control(words.chooseTime)?.disabled).toBe(true);
});

it('does not report a late stock rejection after leaving checkout', async () => {
  const { show, order, onSoldOut, onOrder } = cart();
  let reject!: (cause: Error) => void;
  order.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await show();
  await chooseFirst();
  await press(tap(words.order));
  expect(order).toHaveBeenCalledTimes(1);
  expect(control(selectedTime)?.accessibilityState?.disabled).toBe(true);
  await act(async () => root.render(null));
  await act(async () => reject(new ApiError(409, '', 'OUT_OF_STOCK')));
  expect(onSoldOut).not.toHaveBeenCalled();
  expect(onOrder).not.toHaveBeenCalled();
});
