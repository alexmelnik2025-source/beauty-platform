import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createElement,
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Text } from 'react-native';
import { ClientApi } from '../src/api';
import { errorText } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { basketWords } from '../src/locales/basketWords';

import { CartPickup } from '../src/screens/CartPickup';
import { salonRow } from '../src/screens/market/marketStock';
import { updateBasketRows, type BasketRow } from '../src/screens/market/basketStock';
import * as pickup from '../src/screens/pickupOrder';
import { cartText, marketText, type Basket } from '../src/shop';
import { Button, Chip, ErrorText, Pressable } from '../src/ui';

const mockScroll = createContext(false);
let mockScale = 2;
const mockPosition = jest.fn<(label: string, inside: boolean) => void>();

jest.mock('react-native', () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    useWindowDimensions: () => ({ width: 320, fontScale: mockScale }),
    View: container,
    Modal: container,
    KeyboardAvoidingView: container,
    ScrollView: ({ children }: { children: ReactNode }) =>
      createElement(mockScroll, { value: true }, children),
    ActivityIndicator: jest.fn(() => null),
    Text: jest.fn(() => null),
  };
});
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: jest.fn(({ children, accessibilityLabel }: ComponentProps<typeof Pressable>) => {
    const inside = useContext(mockScroll);
    if (accessibilityLabel) mockPosition(accessibilityLabel, inside);
    return children;
  }),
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
const pickupAt = '2030-01-02T10:00:00Z';
const when = [words.when, words.choose, salon.name].join(', ');
const remove = marketText.pl.remove + ': Olejek, Studio';

let root: Root;
beforeEach(() => {
  mockScale = 2;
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
  const stock = jest.spyOn(api, 'salonProducts').mockResolvedValue(shop);
  const order = jest.spyOn(pickup, 'orderPickup').mockRejectedValue(new Error('unexpected order'));
  jest.spyOn(pickup, 'pickupSchedule').mockResolvedValue({
    timezone: 'UTC',
    days: [{ date: '2030-01-02', slots: [{ time: '10:00', pickupAt }] }],
  });

  const onClose = jest.fn();
  function Screen() {
    const [basket, onChange] = useState<Basket>(new Map([['oil', 1]]));
    const [items, setItems] = useState<BasketRow[]>(() => [
      salonRow(salon, shop, shop.products[0]!, undefined),
    ]);
    return createElement(CartPickup, {
      api,
      items,
      basket,
      onChange,
      signedIn: true,
      locale: 'pl',
      t,
      onSoldOut: jest.fn(),
      onClose,
      onOpen: jest.fn(),
      onFresh: (fresh) => setItems((rows) => updateBasketRows(rows, fresh, basket)),
    });
  }
  return {
    stock,
    order,
    onClose,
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

it('retries a failed stock read and ignores its late sellout after the basket is emptied', async () => {
  const { stock, show, onClose } = cart();
  const offline = new Error('offline');
  let finish!: (value: typeof shop) => void;
  stock.mockRejectedValueOnce(offline).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await show();
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(errorText(offline, t));
  const retry = jest.mocked(Button).mock.calls.find(([p]) => p.label === t.retry)![0];
  await act(async () => retry.onPress());
  expect(stock).toHaveBeenCalledTimes(2);
  const signal = stock.mock.calls[1]![1];
  expect(signal?.aborted).toBe(false);
  const controlBeforeRemoval = control(remove)!;
  jest.mocked(Pressable).mockClear();
  jest.mocked(Text).mockClear();
  jest.mocked(ErrorText).mockClear();
  jest.mocked(Button).mockClear();
  await act(async () => controlBeforeRemoval.onPress!(null!));
  expect(signal?.aborted).toBe(true);
  await act(async () => finish({ ...shop, products: [] }));
  expect(jest.mocked(Text).mock.calls.map(([p]) => p)).toContainEqual(
    expect.objectContaining({ role: 'status', children: marketText.pl.empty }),
  );
  expect(ErrorText).not.toHaveBeenCalled();
  expect(Button).not.toHaveBeenCalled();
  expect(control(when)).toBeUndefined();
  expect(control(words.chooseTime)).toBeUndefined();
  await act(async () => control(cartText.pl.close)!.onPress!(null!));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('checks stock once on a double tap and blocks a newly sold-out item before submission', async () => {
  const { stock, show, order } = cart();
  await show();
  await chooseTime();
  const submit = control(words.order)!;
  expect(submit.disabled).toBe(false);
  stock.mockResolvedValueOnce({ ...shop, products: [{ ...shop.products[0]!, available: false }] });
  await act(async () => {
    submit.onPress!(null!);
    submit.onPress!(null!);
  });
  expect(stock).toHaveBeenCalledTimes(2);
  expect(order).not.toHaveBeenCalled();
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(basketWords.pl.soldOut);
  expect(control(words.order)?.accessibilityState).toMatchObject({ disabled: true, busy: false });
  expect(control(remove)?.disabled).toBe(false);
});

it('moves the order button into the scrolling basket at 320 px and 200% without losing the slot', async () => {
  mockScale = 1;
  const { show, stock } = cart();
  await show();
  await chooseTime();
  expect(mockPosition).toHaveBeenCalledWith(words.order, false);
  mockPosition.mockClear();
  jest.mocked(Pressable).mockClear();
  mockScale = 2;
  await show();
  expect(mockPosition).toHaveBeenCalledWith(words.order, true);
  expect(mockPosition).not.toHaveBeenCalledWith(words.order, false);
  expect(control(words.order)?.disabled).toBe(false);
  expect(stock).toHaveBeenCalledTimes(1);
});
