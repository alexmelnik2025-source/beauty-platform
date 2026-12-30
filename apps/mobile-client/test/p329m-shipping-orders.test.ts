import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ShippingOrder } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ShippingOrders } from '../src/screens/ShippingOrders';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
}));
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

const order = {
  id: 'one',
  status: 'shipped',
  items: [{ name: 'Wax', quantity: 2 }],
  totalGrosze: 2500,
  currency: 'PLN',
  carrier: 'inpost',
  trackingNumber: '12345',
} as ShippingOrder;

function button(label: string) {
  return vi.mocked(Button).mock.calls.findLast(([props]) => props.label === label)?.[0];
}

async function press(label: string) {
  const action = button(label);
  expect(action).toBeDefined();
  vi.mocked(Button).mockClear();
  await act(async () => action!.onPress());
}

async function history(first: ShippingOrder[]) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const load = vi
    .spyOn(api, 'shippingOrders')
    .mockResolvedValueOnce({ orders: first })
    .mockResolvedValue({ orders: [order] });
  await act(async () => root.render(createElement(ShippingOrders, { api, t, locale: 'pl' })));
  await press(t.shipping.orders);
  return load;
}

it.each([
  { id: '  ' },
  { items: [] },
  { totalGrosze: -1 },
  { pickupAt: {} },
  { carrier: {} },
  { status: undefined },
  { status: 'tracking' },
  { trackingNumber: {} },
  { pickupAt: '2026-12-29T12:00:00Z', salonName: {} },
  { items: [{ name: 'Wax', quantity: 0 }] },
  { items: [{ name: 'Wax', quantity: 1.5 }] },
  { items: [{ name: ' ', quantity: 1 }] },
  { totalGrosze: null },
  { currency: '' },
])('rejects an incomplete order %j and accepts a corrected retry', async (fields) => {
  const load = await history([{ ...order, ...fields } as ShippingOrder]);
  expect(vi.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
  expect(button(t.shipping.tracking)).toBeUndefined();
  await press(t.retry);
  expect(button(t.shipping.tracking)?.a11yLabel).toBe(t.shipping.tracking + ': 12345');
  expect(load).toHaveBeenCalledTimes(2);
});

it('shows tracking only for shipped orders with a supported carrier', async () => {
  await history([
    { ...order, id: 'two', status: 'delivered' },
    { ...order, id: 'three', carrier: 'other' },
    { ...order, id: 'four', trackingNumber: null },
    order,
  ]);
  const links = vi
    .mocked(Button)
    .mock.calls.filter(([props]) => props.label === t.shipping.tracking);
  expect(links).toHaveLength(1);
  expect(links[0]?.[0].a11yLabel).toBe(t.shipping.tracking + ': 12345');
});
