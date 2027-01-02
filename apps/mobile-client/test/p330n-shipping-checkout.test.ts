import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ShippingOrder } from '../src/api';
import { ClientMarketContext } from '../src/clientMarket';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import type { SellerOrder } from '../src/shop';
import { useProductLock } from '../src/screens/VisitProductsCard';
import { ShippingCheckout } from '../src/screens/ShippingCheckout';
const buttons = new Map<string, () => void>();
const blocked = new Set<string>();
type Input = {
  accessibilityLabel: string;
  value: string;
  error?: string;
  onChangeText: (text: string) => void;
};
const inputs = new Map<string, Input>();
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (s: unknown) => s },
    View: wrap,
    ScrollView: wrap,
    KeyboardAvoidingView: wrap,
    Text: () => null,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  };
});
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  ErrorText: () => null,
  Button: () => null,
  Pressable: (props: { accessibilityLabel: string; disabled?: boolean; onPress: () => void }) => {
    const { accessibilityLabel: label, disabled, onPress } = props;
    useEffect(() => {
      if (disabled) blocked.add(label);
      else buttons.set(label, onPress);
      return () => {
        blocked.delete(label);
        buttons.delete(label);
      };
    });
    return null;
  },
  FieldInput: (props: Input) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
const t = DICTIONARIES.pl;
const contact = { name: 'Anna', phone: '600100200', email: 'anna@example.test' };
const address = { street: 'Polna 2', postalCode: '00-001', city: 'Warszawa' };
const item = { productId: 'sku', quantity: 1 };
function client() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  return api;
}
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
  vi.clearAllMocks();
  buttons.clear();
  inputs.clear();
});
const words = basketParts.pl;
const offer = {
  productId: 'sku',
  currency: 'PLN',
  available: true,
  fulfillment: ['shipping' as const],
  priceGrosze: 1000,
  shippingPriceGrosze: 500,
  salon: { name: 'Salon', slug: 'salon', city: 'Warszawa', addressLine: 'Polna' },
};
const ordered = vi.fn();
function Basket({ api, signedIn }: { api: ClientApi; signedIn: boolean }) {
  const basket = {
    offer,
    items: [item],
    checkoutItems: [item],
    deliveryItems: [{ ...item, expectedPriceGrosze: offer.priceGrosze }],
    subtotal: 1000,
    fee: 500,
  };
  return createElement(ShippingCheckout, {
    t,
    locale: 'pl',
    api,
    signedIn,
    offer,
    cart: {
      order: { ...basket, courier: true } as SellerOrder,
      lock: useProductLock(),
      onDone: ordered,
      confirm,
      soldOut: false,
    },
  });
}
const confirm = vi.fn(async () => true);
async function open(last: unknown) {
  const api = client();
  vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({
    orders: last ? [last as ShippingOrder] : [],
  });
  const post = vi
    .spyOn(api, 'orderDelivery')
    .mockRejectedValue(
      new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'city' }, { path: 'postalCode' }]),
    );
  await act(async () => root.render(createElement(Basket, { api, signedIn: true })));
  return post;
}
async function submitTwice() {
  const press = buttons.get(words.order)!;
  await act(async () => {
    press();
    press();
  });
}
it('keeps valid fields when the saved postal code is not text', async () => {
  await open({ ...address, postalCode: 12345 });
  expect(inputs.get(t.shipping.street)?.value).toBe(address.street);
  expect(inputs.get(t.shipping.postalCode)?.value).toBe('');
  expect(blocked.has(words.addAddress)).toBe(true);
});
it('marks only invalid fields locally without sending an order', async () => {
  const post = await open(null);
  for (const key of ['street', 'city', 'postalCode'] as const)
    act(() =>
      inputs.get(t.shipping[key])!.onChangeText(key === 'postalCode' ? '123' : address[key]),
    );
  await submitTwice();
  expect(inputs.get(t.shipping.postalCode)?.error).toBe(t.shipping.postalCode);
  expect(inputs.get(t.shipping.city)?.error).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});
it('opens saved address errors and keeps them visible until edited', async () => {
  const post = await open(address);
  await submitTwice();
  expect(post).toHaveBeenCalledTimes(1);
  expect(inputs.get(t.shipping.city)?.error).toBe(t.shipping.invalid);
  const toggle = () => [...buttons.keys()].find((label) => label.includes(address.street));
  expect(toggle()).toBeUndefined();
  act(() => inputs.get(t.shipping.city)!.onChangeText('Kraków'));
  expect(inputs.get(t.shipping.city)?.error).toBeUndefined();
  expect(inputs.get(t.shipping.postalCode)?.error).toBe(t.shipping.postalCode);
  act(() => inputs.get(t.shipping.postalCode)!.onChangeText('30-001'));
  expect(toggle()).toBeDefined();
  act(() => inputs.get(t.shipping.city)!.onChangeText(''));
  expect(toggle()).toBeUndefined();
});
it('does not send an address after leaving during basket confirmation', async () => {
  const post = await open(address);
  let finish!: (ok: boolean) => void;
  confirm.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await submitTwice();
  expect(confirm).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish(true));
  expect(post).not.toHaveBeenCalled();
});

it.each(['PL', 'DE'])(
  'prefills the saved Market address only for the checkout country (%s)',
  async (country) => {
    const api = client();
    vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
    vi.spyOn(api, 'shippingOrders').mockResolvedValue({
      orders: [{ ...address, name: contact.name } as ShippingOrder],
    });
    const saved = { ...address, street: 'Nowa 4', phone: '+48600200300' };
    const market = {
      selected: { country },
      profile: { selection: { country, address: saved } },
    } as unknown as React.ContextType<typeof ClientMarketContext>;
    await act(async () =>
      root.render(
        createElement(
          ClientMarketContext.Provider,
          { value: market },
          createElement(Basket, { api, signedIn: true }),
        ),
      ),
    );
    const street = country === 'PL' ? saved.street : address.street;
    const toggle = [...buttons.keys()].find((key) => key.includes(street));
    expect(toggle).toBeDefined();
    act(() => buttons.get(toggle!)!());
    expect(inputs.get(t.shipping.street)?.value).toBe(street);
    if (country === 'PL') expect(inputs.get(t.book.phone)?.value).toBe('+48 600 200 300');
  },
);
