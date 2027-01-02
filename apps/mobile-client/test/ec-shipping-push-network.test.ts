import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientAppointment, type ShippingOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import type { SellerOrder } from '../src/shop';
import { useProductLock } from '../src/screens/VisitProductsCard';
import { ShippingCheckout } from '../src/screens/ShippingCheckout';
import { PushVisit } from '../src/screens/PushVisit';

const buttons = new Map<string, () => void>();
const blocked = new Set<string>();
type Input = {
  accessibilityLabel: string;
  value: string;
  editable: boolean;
  onChangeText: (text: string) => void;
};
const inputs = new Map<string, Input>();
const showVisit = vi.fn();
const headings = new Set<string>();
vi.mock('../src/screens/VisitScreen', () => ({
  VisitScreen: ({ visit }: { visit: ClientAppointment }) => {
    showVisit(visit.id);
    return null;
  },
}));
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (s: unknown) => s },
    View: wrap,
    ScrollView: wrap,
    KeyboardAvoidingView: wrap,
    Text: () => null,
    useWindowDimensions: () => ({ fontScale: 1 }),
  };
});
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: ({ children }: { children: string }) => {
    headings.add(children);
    return null;
  },
  Disclosure: () => null,
  ErrorText: () => null,
  LoadingCards: () => null,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    buttons.set(label, onPress);
    return null;
  },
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
const props = {
  locale: 'pl' as const,
  t,
  onBack: vi.fn(),
  onSessionEnded: vi.fn(),
  onBook: vi.fn(),
  onChanged: vi.fn(),
};
const contact = { name: 'Anna', phone: '600100200', email: 'anna@example.test' };
const address = { street: 'Polna 2', postalCode: '00-001', city: 'Warszawa' };
const item = { productId: 'sku', quantity: 1 };
const lost = new TypeError('offline');
function client() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  return api;
}
let root: Root;
beforeEach(() => {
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
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  buttons.clear();
  inputs.clear();
  headings.clear();
});
async function checkout(api: ClientApi, signedIn = true) {
  await act(async () =>
    root.render(
      createElement(ShippingCheckout, {
        ...props,
        api,
        signedIn,
        onDone: vi.fn(),
        productName: 'Serum',
        offer: {
          productId: 'sku',
          currency: 'PLN',
          available: true,
          fulfillment: ['shipping'],
          priceGrosze: 1000,
          shippingPriceGrosze: 500,
          salon: { name: 'Salon', slug: 'salon', city: 'Warszawa', addressLine: 'Polna' },
        },
      }),
    ),
  );
}
async function press(label: string, twice = false) {
  const action = buttons.get(label)!;
  buttons.delete(label);
  await act(async () => {
    action();
    if (twice) action();
  });
}
function fill(label: string, value: string) {
  act(() => inputs.get(label)!.onChangeText(value));
}
function tick() {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
}
it('keeps contact and a blank address after history fails', async () => {
  const api = client();
  vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
  vi.spyOn(api, 'shippingOrders').mockRejectedValue(lost);
  await checkout(api);
  expect(inputs.get(t.book.name)?.value).toBe(contact.name);
  expect(inputs.get(t.book.email)?.value).toBe(contact.email);
  expect(inputs.get(t.shipping.street)?.value).toBe('');
  expect(buttons.has(t.retry)).toBe(false);
});
it.each(['timeout', 'back'])('aborts both checkout reads on %s', async (action) => {
  const api = client();
  const person = vi.spyOn(api, 'clientContact').mockReturnValue(new Promise(() => {}));
  const history = vi.spyOn(api, 'shippingOrders').mockReturnValue(new Promise(() => {}));
  await checkout(api);
  if (action === 'timeout') await tick();
  else await act(async () => root.render(null));
  for (const read of [person, history]) expect(read.mock.calls[0]?.[0]?.aborted).toBe(true);
});
it('aborts stalled history without losing contact', async () => {
  const api = client();
  vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
  const history = vi.spyOn(api, 'shippingOrders').mockReturnValue(new Promise(() => {}));
  await checkout(api);
  await tick();
  expect(history.mock.calls[0]?.[0]?.aborted).toBe(true);
  expect(inputs.get(t.book.phone)?.value).toBe(contact.phone);
});
function order(overrides: Partial<ShippingOrder> = {}) {
  return {
    ...address,
    createdAt: new Date().toISOString(),
    paymentMethod: 'cod',
    items: [item],
    currency: 'PLN',
    totalGrosze: 1500,
    ...overrides,
  } as ShippingOrder;
}
it.each(['found', 'missing', 'unavailable'])(
  'checks original delivery before retry when history is %s',
  async (result) => {
    const api = client();
    vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
    const history = vi.spyOn(api, 'shippingOrders').mockResolvedValueOnce({ orders: [order()] });
    const post = vi
      .spyOn(api, 'orderDelivery')
      .mockRejectedValueOnce(lost)
      .mockResolvedValue(order());
    await checkout(api);
    await press(t.shipping.submit);
    expect(buttons.has(t.retry)).toBe(true);
    if (result === 'unavailable') history.mockRejectedValueOnce(lost);
    else
      history.mockResolvedValueOnce({
        orders:
          result === 'found'
            ? [order()]
            : [
                order({ createdAt: new Date(Date.now() - 1000).toISOString() }),
                order({ paymentMethod: 'at_salon' }),
                order({ items: [{ ...item, quantity: 2, name: 'Serum', unitPriceGrosze: 1000 }] }),
              ],
      });
    if (result === 'found') fill(t.shipping.street, 'Polna 3');
    await press(result === 'found' ? t.shipping.submit : t.retry, true);
    expect(history).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledTimes(result === 'missing' ? 2 : 1);
    if (result === 'missing') expect(post.mock.calls[1]?.[2]).toBe(post.mock.calls[0]?.[2]);
    expect(headings.has(t.shipping.done)).toBe(result !== 'unavailable');
    if (result === 'unavailable') expect(buttons.has(t.retry)).toBe(true);
  },
);
it('retries one guest code, opens the field and protects a lost delivery with the original key', async () => {
  const api = client();
  const code = vi.spyOn(api, 'shippingCode').mockRejectedValueOnce(lost).mockResolvedValue({});
  const post = vi
    .spyOn(api, 'orderDelivery')
    .mockRejectedValueOnce(lost)
    .mockResolvedValue(order());
  await checkout(api, false);
  for (const key of ['name', 'phone', 'email'] as const) fill(t.book[key], contact[key]);
  for (const key of ['street', 'postalCode', 'city'] as const) fill(t.shipping[key], address[key]);
  await press(t.signIn.sendCode, true);
  expect(code).toHaveBeenCalledTimes(1);
  await press(t.retry, true);
  expect(code).toHaveBeenCalledTimes(2);
  expect(inputs.get(t.signIn.code)?.value).toBe('');
  fill(t.signIn.code, '123456');
  await press(t.shipping.submit, true);
  expect(inputs.get(t.shipping.street)?.editable).toBe(false);
  await press(t.retry, true);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(headings.has(t.shipping.done)).toBe(true);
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
      confirm: async () => true,
      soldOut: false,
    },
  });
}
it('asks for a new address at once and names on the button what is missing', async () => {
  const api = client();
  vi.spyOn(api, 'clientContact').mockResolvedValue({ ...contact, phone: null });
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  const post = vi.spyOn(api, 'orderDelivery').mockResolvedValue(order());
  await act(async () => root.render(createElement(Basket, { api, signedIn: true })));
  expect(inputs.has(t.book.email)).toBe(false);
  expect(blocked).toContain(words.addAddress);
  for (const key of ['street', 'postalCode', 'city'] as const) fill(t.shipping[key], address[key]);
  expect(blocked).toContain(words.addDetails);
  fill(t.book.phone, contact.phone);
  await press(words.order, true);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0]![1]).toMatchObject({ ...address, phone: '+48600100200' });
  expect(ordered).toHaveBeenCalledTimes(1);
});
it('shows a known address as one line that opens the same fields', async () => {
  const api = client();
  vi.spyOn(api, 'clientContact').mockResolvedValue(contact);
  const last = order({ name: 'Anna', phone: '+48600100200' });
  vi.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [last] });
  await act(async () => root.render(createElement(Basket, { api, signedIn: true })));
  expect(inputs.size).toBe(0);
  expect(buttons.has(words.order)).toBe(true);
  const line = [...buttons.keys()].find((name) => name.includes(address.street))!;
  await press(line);
  expect(inputs.get(t.shipping.street)?.value).toBe(address.street);
  fill(t.shipping.city, '');
  expect(blocked).toContain(words.addAddress);
});
async function push(api: ClientApi, id = 'first') {
  await act(async () => root.render(createElement(PushVisit, { ...props, api, id })));
}
it.each(['back', 'id', 'account', 'timeout'])('ignores a late visit after %s', async (action) => {
  const api = client();
  let resolve!: (visit: ClientAppointment) => void;
  const read = vi
    .spyOn(api, 'appointment')
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValue({ id: 'next' } as ClientAppointment);
  await push(api);
  if (action === 'back') await press(t.visit.back);
  if (action === 'id') await push(api, 'next');
  if (action === 'account') await push(clientWithVisit());
  if (action === 'timeout') {
    await tick();
    await press(t.retry, true);
    expect(read).toHaveBeenCalledTimes(2);
  }
  expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
  await act(async () => resolve({ id: 'first' } as ClientAppointment));
  expect(showVisit).not.toHaveBeenCalledWith('first');
  if (action !== 'back') expect(showVisit).toHaveBeenCalledWith('next');
});
function clientWithVisit() {
  const api = client();
  vi.spyOn(api, 'appointment').mockResolvedValue({ id: 'next' } as ClientAppointment);
  return api;
}
it('ends the session on 401 even while signedIn is true', async () => {
  const api = client();
  vi.spyOn(api, 'appointment').mockRejectedValue(new ApiError(401, 'expired'));
  await push(api);
  expect(props.onSessionEnded).toHaveBeenCalledTimes(1);
  expect(buttons.has(t.retry)).toBe(false);
});

it.each([200, 401])(
  'isolates a late HTTP %i from a new session on the same client',
  async (status) => {
    let session = 'first';
    let finish!: (response: Response) => void;
    const api = new ClientApi(
      '',
      { get: async () => session, set: async () => {} },
      async (url) => {
        if (url.endsWith('/me')) return Response.json({ id: session, locale: 'pl' });
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      },
    );
    await api.restore();
    await push(api);
    session = 'second';
    await api.restore();
    await act(async () => finish(Response.json({ id: 'first' }, { status })));
    expect(showVisit).not.toHaveBeenCalled();
    expect(props.onSessionEnded).not.toHaveBeenCalled();
    expect(api.signedIn).toBe(true);
  },
);
