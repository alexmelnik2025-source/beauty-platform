import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ShippingOrder } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { ShippingOrders } from '../src/screens/ShippingOrders';

type Props = {
  children?: ReactNode;
  role?: string;
  label?: string;
  a11yLabel?: string;
  onPress?: () => void;
};

const visible = new Set<Props>();
function Control(props: Props) {
  useLayoutEffect(() => {
    visible.add(props);
    return () => {
      visible.delete(props);
    };
  }, [props]);
  return null;
}
function Container({ children }: Props) {
  return children;
}
vi.mock('react-native', () => ({ View: Container, Text: Control }));
vi.mock('../src/ui', () => ({ Card: Container, Button: Control, ErrorText: Control }));

const order = {
  id: 'one',
  status: 'shipped',
  items: [{ name: 'Wax', quantity: 2 }],
  totalGrosze: 2500,
  currency: 'PLN',
  carrier: 'inpost',
  trackingNumber: '12345',
} as ShippingOrder;

let root: ReturnType<typeof createRoot>;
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

function button(label: string) {
  return [...visible].find((props) => props.label === label);
}
function texts() {
  return [...visible].map(({ children }) =>
    Array.isArray(children) ? children.join('') : children,
  );
}
async function press(label: string) {
  const action = button(label)?.onPress;
  expect(action).toBeDefined();
  await act(async () => action!());
}

async function history() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const load = vi.spyOn(api, 'shippingOrders');
  const render = () =>
    act(async () => root.render(createElement(ShippingOrders, { api, t, locale: 'pl' })));
  await render();
  return { load, render };
}

it('removes the previous tracking action when the same shipment loses its number', async () => {
  const { load } = await history();
  load
    .mockResolvedValueOnce({ orders: [order] })
    .mockResolvedValueOnce({ orders: [{ ...order, trackingNumber: null }] });
  await press(t.shipping.orders);
  expect(button(t.shipping.tracking)?.a11yLabel).toBe(t.shipping.tracking + ': 12345');
  await press(t.visits.refresh);
  expect(button(t.shipping.tracking)).toBeUndefined();
  expect(texts()).toContain('Wax × 2');
  expect(texts()).toContainEqual(expect.stringContaining(t.shipping.shipped));
  expect(texts()).toContainEqual(expect.stringContaining('InPost'));
  expect(texts()).not.toContainEqual(expect.stringContaining('12345'));
  expect(button(t.retry)).toBeUndefined();
});

it.each([{ status: 'in_transit' }, { items: [{ name: 'Oil' }] }])(
  'withdraws the empty announcement on a mixed response with %j until a valid retry',
  async (invalid) => {
    const { load } = await history();
    load
      .mockResolvedValueOnce({ orders: [] })
      .mockResolvedValueOnce({
        orders: [order, { ...order, id: 'two', ...invalid } as ShippingOrder],
      })
      .mockResolvedValueOnce({ orders: [order] });
    await press(t.shipping.orders);
    expect([...visible]).toContainEqual(
      expect.objectContaining({ role: 'status', children: t.shipping.empty }),
    );
    await press(t.visits.refresh);
    expect(texts()).toContain(t.error.network);
    expect(texts()).not.toContain(t.shipping.empty);
    expect(texts()).not.toContain('Wax × 2');
    expect(button(t.shipping.tracking)).toBeUndefined();
    await press(t.retry);
    expect(texts()).toContain('Wax × 2');
    expect(texts()).not.toContain(t.error.network);
    expect(button(t.retry)).toBeUndefined();
  },
);

it('aborts a pending refresh on screen unmount and loads independently on return', async () => {
  const { load, render } = await history();
  const late = Promise.withResolvers<{ orders: ShippingOrder[] }>();
  load
    .mockResolvedValueOnce({ orders: [order] })
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ orders: [{ ...order, trackingNumber: '67890' }] });
  await press(t.shipping.orders);
  await press(t.visits.refresh);
  const signal = load.mock.calls[1]?.[0];
  expect(signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await render();
  await press(t.shipping.orders);
  expect(button(t.shipping.tracking)?.a11yLabel).toBe(t.shipping.tracking + ': 67890');
  await act(async () => late.resolve({ orders: [] }));
  expect(button(t.shipping.tracking)?.a11yLabel).toBe(t.shipping.tracking + ': 67890');
  expect(texts()).not.toContain(t.shipping.empty);
  expect(load).toHaveBeenCalledTimes(3);
});
