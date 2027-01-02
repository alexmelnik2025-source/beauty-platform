import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ShippingOrder, type ShopOffer } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { ShippingCheckout } from '../src/screens/ShippingCheckout';
import { useProductLock } from '../src/screens/VisitProductsCard';

type Input = {
  accessibilityLabel: string;
  value: string;
  onChangeText: (text: string) => void;
  'aria-describedby'?: string;
};
type Button = { accessibilityLabel: string; disabled?: boolean; onPress: () => void };
const inputs = new Map<string, Input>();
const buttons = new Map<string, Button>();
const alerts = new Map<string, string>();
const labels = new Set<string>();

function capture<T extends { accessibilityLabel: string }>(map: Map<string, T>) {
  return function Control(props: T) {
    useEffect(() => {
      map.set(props.accessibilityLabel, props);
      return () => {
        map.delete(props.accessibilityLabel);
      };
    });
    return null;
  };
}

vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web', select: (values: { web: unknown }) => values.web },
    StyleSheet: { create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: wrap,
    ScrollView: wrap,
    KeyboardAvoidingView: wrap,
    ActivityIndicator: () => null,
    TextInput: (props: Input) => InputControl(props),
    Pressable: (props: Button) => ButtonControl(props),
    Text: ({
      children,
      nativeID,
      role,
    }: {
      children: ReactNode;
      nativeID: string;
      role: string;
    }) => {
      useEffect(() => {
        if (role === 'alert') {
          alerts.set(nativeID, [children].flat().join(''));
          return () => {
            alerts.delete(nativeID);
          };
        }
        if (typeof children === 'string') {
          labels.add(children);
          return () => {
            labels.delete(children);
          };
        }
      });
      return null;
    },
  };
});
const InputControl = capture(inputs);
const ButtonControl = capture(buttons);
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));

const t = DICTIONARIES.pl;
const offer: ShopOffer = {
  productId: 'sku',
  currency: 'PLN',
  available: true,
  fulfillment: ['shipping'],
  priceGrosze: 1000,
  shippingPriceGrosze: 500,
  salon: { name: 'Salon', slug: 'salon', city: 'Warszawa', addressLine: 'Polna' },
};
const address = { street: 'Polna 2', city: 'Warszawa', postalCode: '00-001' };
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
  vi.unstubAllGlobals();
});

function setup() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'clientContact').mockResolvedValue({
    name: 'Anna',
    phone: '600100200',
    email: 'anna@example.test',
  });
  const history = vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  const post = vi.spyOn(api, 'orderDelivery').mockRejectedValue(new TypeError('offline'));
  const onDone = vi.fn();
  const confirm = vi.fn(async () => true);
  function Checkout({ quantity }: { quantity?: number }) {
    const lock = useProductLock();
    const props = { api, signedIn: true, t, locale: 'pl' as const, offer };
    if (!quantity)
      return createElement(ShippingCheckout, {
        ...props,
        productName: 'Serum',
        onBack: vi.fn(),
        onDone,
      });
    const items = [{ productId: offer.productId, quantity }];
    return createElement(ShippingCheckout, {
      ...props,
      cart: {
        lock,
        onDone,
        confirm,
        soldOut: false,
        order: {
          offer,
          items,
          checkoutItems: items,
          deliveryItems: items.map((item) => ({ ...item, expectedPriceGrosze: offer.priceGrosze })),
          subtotal: 1000 * quantity,
          fee: 500,
          courier: true,
        },
      },
    });
  }
  async function render(quantity?: number) {
    await act(async () => root.render(createElement(Checkout, { quantity })));
  }
  return { render, post, history, onDone, confirm };
}

function edit(label: string, value: string) {
  act(() => inputs.get(label)!.onChangeText(value));
}
function fillAddress() {
  for (const field of ['street', 'city', 'postalCode'] as const)
    edit(t.shipping[field], address[field]);
}
async function press(label: string, twice = false) {
  const button = buttons.get(label)!;
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
    if (twice) button.onPress();
  });
}
function checkError(label: string, hint: string) {
  const input = inputs.get(label)!;
  expect(input).toMatchObject({ 'aria-invalid': true, accessibilityHint: hint });
  expect(input['aria-describedby']).toBeTruthy();
  expect(alerts.get(input['aria-describedby']!)).toBe('! ' + hint);
}

it('links empty address errors to each input and validates trimmed street and city limits', async () => {
  const { render, post } = setup();
  await render();
  await press(t.shipping.submit);
  checkError(t.shipping.street, t.shipping.invalid);
  checkError(t.shipping.city, t.shipping.invalid);
  checkError(t.shipping.postalCode, t.shipping.postalCode);
  edit(t.shipping.street, '   ');
  edit(t.shipping.city, 'a'.repeat(101));
  edit(t.shipping.postalCode, address.postalCode);
  await press(t.shipping.submit);
  checkError(t.shipping.street, t.shipping.invalid);
  checkError(t.shipping.city, t.shipping.invalid);
  expect(inputs.get(t.shipping.postalCode)).toMatchObject({ 'aria-invalid': false });
  expect(alerts.size).toBe(2);
  expect(post).not.toHaveBeenCalled();
});

it('keeps the rejected street marked until corrected and submits the correction only once', async () => {
  const { render, post } = setup();
  post
    .mockRejectedValueOnce(new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'street' }]))
    .mockResolvedValueOnce({ currency: 'PLN', totalGrosze: 1500 } as ShippingOrder);
  await render();
  fillAddress();
  await press(t.shipping.submit, true);
  expect(post).toHaveBeenCalledTimes(1);
  edit(t.shipping.city, 'Kraków');
  checkError(t.shipping.street, t.shipping.invalid);
  expect(alerts.size).toBe(1);
  edit(t.shipping.street, ' Polna 4 ');
  expect(alerts.size).toBe(0);
  await press(t.shipping.submit, true);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1]?.[1]).toMatchObject({
    street: 'Polna 4',
    city: 'Kraków',
    postalCode: address.postalCode,
  });
  expect(labels.has(t.shipping.done)).toBe(true);
});

it('retries a 503 with the updated basket and a new key even on a double tap', async () => {
  const { render, post, onDone, confirm } = setup();
  const result = { currency: 'PLN', totalGrosze: 2500 } as ShippingOrder;
  post.mockRejectedValueOnce(new ApiError(503, '')).mockResolvedValueOnce(result);
  await render(1);
  expect(buttons.get(basketParts.pl.addAddress)?.disabled).toBe(true);
  for (const label of [t.shipping.street, t.shipping.city, t.shipping.postalCode]) {
    expect(labels.has(label)).toBe(true);
    expect(inputs.get(label)).toMatchObject({ value: '', placeholder: undefined });
  }
  fillAddress();
  await press(basketParts.pl.order, true);
  expect(post).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
  expect(alerts.size).toBe(1);
  await render(2);
  await press(t.retry, true);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(post.mock.calls.map(([, body]) => body.items)).toEqual([
    [{ productId: 'sku', quantity: 1, expectedPriceGrosze: 1000 }],
    [{ productId: 'sku', quantity: 2, expectedPriceGrosze: 1000 }],
  ]);
  expect(post.mock.calls[1]?.[2]).toBeTruthy();
  expect(post.mock.calls[1]?.[2]).not.toBe(post.mock.calls[0]?.[2]);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(result);
  expect(buttons.has(t.retry)).toBe(false);
});

it('aborts the retry lookup on exit and ignores a late empty history', async () => {
  const { render, post, history, onDone, confirm } = setup();
  await render(1);
  fillAddress();
  await press(basketParts.pl.order);
  let finish!: () => void;
  history.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ orders: [] });
    }),
  );
  await press(t.retry, true);
  expect(history).toHaveBeenCalledTimes(2);
  const signal = history.mock.calls[1]![0]!;
  expect(signal.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
});
