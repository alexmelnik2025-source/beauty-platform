import {
  act,
  createElement as h,
  useLayoutEffect,
  useImperativeHandle,
  type ReactNode,
  type Ref,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ApiError,
  ClientApi,
  type MarketProfile,
  type ShippingOrder,
  type ShopOffer,
} from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { basketWords } from '../src/locales/basketWords';
import { basketParts } from '../src/locales/basketParts';
import { addressWords } from '../src/locales/marketAddress';
import { shippingSummary } from '../src/locales/shippingSummary';
import { MarketAddress } from '../src/screens/MarketAddress';
import { ShippingCheckout } from '../src/screens/ShippingCheckout';
import { useProductLock } from '../src/screens/VisitProductsCard';

type Input = {
  accessibilityLabel: string;
  value: string;
  onChangeText: (text: string) => void;
  ref?: Ref<{ focus: () => void }>;
};
type Button = { accessibilityLabel: string; onPress: () => void; disabled?: boolean };
const inputs = new Map<string, Input>();
const buttons = new Map<string, Button>();
const texts = new Set<string>();
const focus = vi.fn();

function useControl<T extends { accessibilityLabel: string }>(controls: Map<string, T>, props: T) {
  useLayoutEffect(() => {
    controls.set(props.accessibilityLabel, props);
    return () => {
      controls.delete(props.accessibilityLabel);
    };
  });
}
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web', select: (options: { web: unknown }) => options.web },
    StyleSheet: { create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: wrap,
    ScrollView: wrap,
    KeyboardAvoidingView: wrap,
    ActivityIndicator: () => null,
    Pressable(props: Button) {
      useControl(buttons, props);
      return null;
    },
    TextInput(props: Input) {
      useControl(inputs, props);
      useImperativeHandle(props.ref, () => ({ focus: () => focus(props.accessibilityLabel) }));
      return null;
    },
    Text({ children }: { children: ReactNode }) {
      useLayoutEffect(() => {
        if (typeof children !== 'string') return;
        texts.add(children);
        return () => {
          texts.delete(children);
        };
      });
      return null;
    },
  };
});
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));

let root: Root;
let api: ClientApi;
const t = DICTIONARIES.pl;
const words = basketParts.pl;
const offer: ShopOffer = {
  productId: 'sku',
  currency: 'PLN',
  available: true,
  fulfillment: ['shipping'],
  priceGrosze: 4999,
  shippingPriceGrosze: 1250,
  freeShippingFromGrosze: 5000,
  salon: { name: 'Salon', slug: 'salon', city: 'Warszawa', addressLine: 'Polna' },
};
const address = {
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  phone: '+48600100200',
};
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
  focus.mockClear();
  api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'clientContact').mockResolvedValue({
    name: 'Anna',
    phone: address.phone,
    email: 'anna@example.test',
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function press(label: string, twice = false) {
  const button = buttons.get(label)!;
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
    if (twice) button.onPress();
  });
}
function edit(label: string, value: string) {
  act(() => inputs.get(label)!.onChangeText(value));
}

const common = { signedIn: true, t, locale: 'pl' as const, offer };
function renderProduct(priceGrosze: number) {
  return act(async () =>
    root.render(
      h(ShippingCheckout, {
        ...common,
        api,
        offer: { ...offer, priceGrosze },
        productName: 'Serum',
        onBack: vi.fn(),
        onDone: vi.fn(),
      }),
    ),
  );
}
it('updates the displayed courier fee and total across the last grosz before free delivery', async () => {
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  const price = (amount: number) => formatPrice(amount, 'PLN', 'pl');
  const total = (amount: number) => fill(shippingSummary.pl.total, { price: price(amount) });
  const courier = (amount: number) => fill(t.shipping.courier, { price: price(amount) });
  await renderProduct(4999);
  expect(texts.has(courier(1250))).toBe(true);
  expect(texts.has(total(6249))).toBe(true);
  await renderProduct(5000);
  expect(texts.has(courier(0))).toBe(true);
  expect(texts.has(total(5000))).toBe(true);
  expect(texts.has(total(6249))).toBe(false);
});

it('sends the displayed unit price and free fee, showing both changes without resubmitting', async () => {
  const last = { ...address, name: 'Anna' } as ShippingOrder;
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [last] });
  const post = vi.spyOn(api, 'orderDelivery').mockRejectedValue(
    new ApiError(409, '', 'PRICE_CHANGED', [
      {
        path: 'items.0.expectedPriceGrosze',
        name: 'Serum',
        oldPriceGrosze: 5000,
        newPriceGrosze: 4999,
      },
      { path: 'expectedShippingGrosze', oldPriceGrosze: 0, newPriceGrosze: 1250 },
    ]),
  );
  await renderProduct(5000);
  await press(t.shipping.submit, true);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0]![1]).toMatchObject({
    expectedShippingGrosze: 0,
    items: [{ productId: 'sku', quantity: 1, expectedPriceGrosze: 5000 }],
  });
  const change = (a: number, b: number) =>
    fill(basketWords.pl.priceChanged, {
      before: formatPrice(a, 'PLN', 'pl'),
      now: formatPrice(b, 'PLN', 'pl'),
    });
  expect(
    texts.has('Serum · ' + change(5000, 4999) + '\n' + words.delivery + ' · ' + change(0, 1250)),
  ).toBe(true);
  expect(texts.has(t.shipping.done)).toBe(false);
});

async function openBasket() {
  const last = { ...address, postalCode: '', name: 'Anna' } as ShippingOrder;
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [last] });
  const confirm = vi.fn(async () => true);
  const onDone = vi.fn();
  const post = vi.spyOn(api, 'orderDelivery');
  function Basket() {
    const items = [{ productId: offer.productId, quantity: 1 }];
    return h(ShippingCheckout, {
      ...common,
      api,
      cart: {
        lock: useProductLock(),
        soldOut: false,
        confirm,
        onDone,
        order: {
          offer,
          items,
          checkoutItems: items,
          deliveryItems: items.map((item) => ({ ...item, expectedPriceGrosze: offer.priceGrosze })),
          subtotal: 4999,
          fee: 1250,
          courier: true,
        },
      },
    });
  }
  await act(async () => root.render(h(Basket)));
  return { confirm, onDone, post };
}

it('opens an incomplete previous delivery and focuses the malformed Polish postcode before confirmation', async () => {
  const { confirm, post } = await openBasket();
  const postal = t.shipping.postalCode;
  expect(inputs.get(postal)).toMatchObject({ value: '', placeholder: undefined });
  expect(inputs.get(t.shipping.city)?.value).toBe(address.city);
  expect(inputs.get(t.shipping.street)?.value).toBe(address.street);
  expect(buttons.get(words.addAddress)?.disabled).toBe(true);
  edit(postal, '000-01');
  await press(words.order);
  expect(focus).toHaveBeenCalledExactlyOnceWith(postal);
  expect(inputs.get(postal)).toMatchObject({ 'aria-invalid': true, accessibilityHint: postal });
  expect(inputs.get(t.shipping.city)).toMatchObject({ 'aria-invalid': false });
  expect(confirm).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  edit(postal, '   ');
  expect(buttons.get(words.addAddress)?.disabled).toBe(true);
});

it('locks the pending basket and reuses the same key and trimmed address on an unchanged 503 retry', async () => {
  const { confirm, post, onDone } = await openBasket();
  const result = { totalGrosze: 6249, currency: 'PLN' } as ShippingOrder;
  let fail!: () => void;
  post
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new ApiError(503, ''));
      }),
    )
    .mockResolvedValueOnce(result);
  edit(t.shipping.postalCode, ' 00-001 ');
  await press(words.order, true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
  expect(buttons.get(words.order)).toMatchObject({
    disabled: true,
    accessibilityState: { busy: true },
  });
  expect(inputs.get(t.shipping.postalCode)).toMatchObject({ editable: false });
  await act(async () => fail());
  expect(onDone).not.toHaveBeenCalled();
  expect(inputs.get(t.shipping.postalCode)).toMatchObject({ editable: true, value: ' 00-001 ' });
  await press(t.retry, true);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]![1]).toMatchObject({
    ...address,
    country: 'PL',
    expectedShippingGrosze: 1250,
    items: [{ productId: 'sku', quantity: 1, expectedPriceGrosze: 4999 }],
  });
  expect(post.mock.calls[0]![2]).toBeTruthy();
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(result);
});

it('ignores a late address from a previous checkout after reopening with empty history', async () => {
  let finish!: () => void;
  const history = vi
    .spyOn(api, 'shippingOrders')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ orders: [{ ...address, name: 'Anna' } as ShippingOrder] });
      }),
    )
    .mockResolvedValueOnce({ orders: [] });
  await renderProduct(4999);
  await act(async () => root.render(null));
  expect(history.mock.calls[0]![0]?.aborted).toBe(true);
  await renderProduct(4999);
  edit(t.shipping.city, 'Kraków');
  await act(async () => finish());
  expect(inputs.get(t.shipping.city)?.value).toBe('Kraków');
  expect(inputs.get(t.shipping.street)?.value).toBe('');
  expect(inputs.get(t.shipping.postalCode)?.value).toBe('');
});

it('recovers from an incomplete market profile and saves only the corrected Polish postcode', async () => {
  const profile: MarketProfile = {
    countries: [
      {
        country: 'PL',
        name: 'Polska',
        defaultLanguage: 'pl',
        currency: 'PLN',
        currencyPrecision: 2,
        addressFields: ['street', 'postalCode', 'city'],
        phonePrefix: '+48',
        localPhonePattern: '^[0-9]{9}$',
        postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
      },
    ],
    selection: { country: 'PL', address: { ...address, postalCode: '00001' } },
  };
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const load = vi
    .spyOn(api, 'marketProfile')
    .mockResolvedValueOnce({
      ...profile,
      selection: { country: 'PL', address: { ...address, street: ' ' } },
    })
    .mockResolvedValueOnce(profile);
  const save = vi
    .spyOn(api, 'saveMarket')
    .mockImplementation(async (selection) => ({ ...profile, selection }));
  const ended = vi.fn();
  function Market() {
    const value = useClientMarket(api, true, ended);
    return h(ClientMarketContext.Provider, { value }, h(MarketAddress, { locale: 'pl', t }));
  }
  await act(async () => root.render(h(Market)));
  const labels = addressWords.pl;
  await press(labels.choose);
  expect(inputs.size).toBe(0);
  await press(t.retry);
  expect(load).toHaveBeenCalledTimes(2);
  expect(inputs.get(labels.postalCode)?.value).toBe('00001');
  await press(labels.save);
  expect(save).not.toHaveBeenCalled();
  expect(inputs.get(labels.postalCode)).toMatchObject({
    'aria-invalid': true,
    accessibilityHint: labels.invalidPostal,
  });
  edit(labels.postalCode, ' 00-001 ');
  await press(labels.save);
  expect(save.mock.calls.map(([choice]) => choice)).toEqual([{ country: 'PL', address }]);
  expect(inputs.size).toBe(0);
});
