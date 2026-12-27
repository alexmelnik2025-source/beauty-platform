import { Linking } from 'react-native';
import { useEffect, useState, isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { OrderTicket, useMarketOrders } from '../src/screens/MarketOrders';
import { ShippingOrders } from '../src/screens/ShippingOrders';
import { orderWords } from '../src/screens/orderWords';
import { type Ticket } from '../src/screens/pickupOrder';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
}));

const order: Ticket = {
  locationId: 'studio',
  createdAt: '2027-01-01T10:00:00Z',
  name: 'Jan',
  email: null,
  phone: null,
  street: null,
  postalCode: null,
  city: null,
  country: 'PL',
  paymentMethod: 'at_salon',
  shippingGrosze: 0,
  carrier: null,
  trackingNumber: null,

  id: 'a',
  status: 'new',
  pickupAt: '2027-01-12T09:15:00Z',
  pickupTimezone: 'Europe/Warsaw',
  salonSlug: 'studio',
  items: [],
  currency: 'PLN',
  totalGrosze: 100,
};
const time = '2027-01-12T10:15:00Z';
const w = orderWords.pl;
const fetchMock = vi.fn<typeof fetch>();
const update = vi.fn();
const onChange = vi.fn();
const success = (data: unknown) => Response.json(data);
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(useState).mockImplementation((initial?: unknown) => [initial, update]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});
function mount() {
  const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
  return () => cleanup?.();
}
function buttons(node: unknown): Record<string, () => void> {
  if (Array.isArray(node)) return Object.assign({}, ...node.map(buttons));
  if (!isValidElement<{ label?: string; onPress?: () => void; children?: unknown }>(node))
    return {};
  const { label, onPress, children } = node.props;
  return label && onPress ? { [label]: onPress } : buttons(children);
}
function form(action: 'time' | 'cancel' = 'cancel', guest = false) {
  vi.mocked(useState)
    .mockReturnValueOnce([false, update])
    .mockReturnValueOnce([action, update])
    .mockReturnValueOnce([time, update]);
  const element = OrderTicket({
    order: guest ? { ...order, editToken: 'edit', statusToken: 'read' } : order,
    t,
    locale: 'pl',
    signedIn: !guest,
    onChange,
  });
  const render = element.type as (props: unknown) => ReactElement;
  return buttons(render(element.props));
}

it('aborts a timed out guest cancellation and confirms it with the public status', async () => {
  fetchMock
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(success({ ...order, status: 'cancelled' }));
  const controls = form('cancel', true);
  controls[w.confirm]!();
  controls[w.confirm]!();
  await vi.advanceTimersByTimeAsync(30000);
  expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(fetchMock.mock.calls[1]![0]).toContain('/public/shop/orders/read');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'cancelled', editToken: 'edit' }),
  );
});
it('checks again before retry and recognizes the same pickup instant without a second PATCH', async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(success({ orders: [order] }))
    .mockResolvedValueOnce(
      success({ orders: [{ ...order, pickupAt: '2027-01-12T10:15:00.000Z' }] }),
    );
  const save = form('time')[w.save]!;
  await save();
  expect(update).toHaveBeenCalledWith(t.error.network);
  expect(onChange).not.toHaveBeenCalled();
  await save();
  expect(onChange).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual([
    'PATCH',
    'GET',
    'GET',
  ]);
});
it('never resends while the check fails and prompts for sign-in on 401', async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError())
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  const cancel = form()[w.confirm]!;
  await cancel();
  await cancel();
  expect(update).toHaveBeenCalledWith(t.book.signInButton);
  expect(onChange).not.toHaveBeenCalled();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
});
it.each(['back', 'unmount'])('ignores a late edit after %s', async (exit) => {
  const late = Promise.withResolvers<Response>();
  fetchMock.mockReturnValue(late.promise);
  const controls = form();
  const cleanup = mount();
  controls[w.confirm]!();
  await tick();
  if (exit === 'back') controls[t.salon.back]!();
  else cleanup();
  expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  update.mockClear();
  late.resolve(success({ ...order, status: 'cancelled' }));
  await tick();
  expect(update).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});
it('isolates the form between guest and client sessions', () => {
  const props = { order, t, locale: 'pl' as const, onChange };
  expect(OrderTicket({ ...props, signedIn: true }).key).not.toBe(
    OrderTicket({ ...props, signedIn: false }).key,
  );
});
it('retains failed guest rows, updates siblings and aborts stalled reads', async () => {
  const first = { ...order, statusToken: 'one' };
  const second = { ...order, id: 'b', statusToken: 'two' };
  vi.mocked(useState).mockReturnValueOnce([[first, second], update]);
  const data = useMarketOrders(false, t);
  data.update(second);
  data.update(first);
  fetchMock
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(success({ ...second, status: 'accepted' }));
  void data.refresh!();
  await vi.advanceTimersByTimeAsync(30000);
  expect(update).toHaveBeenCalledWith([first, { ...second, status: 'accepted' }]);
  expect(update).toHaveBeenCalledWith(t.error.network);
  expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
});
it('offers a shipping retry, ignores the closed request and accepts only the new list', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const late = Promise.withResolvers<{ orders: Ticket[] }>();
  const load = vi
    .spyOn(api, 'shippingOrders')
    .mockReturnValueOnce(late.promise)
    .mockRejectedValueOnce(new ApiError(503, 'offline'))
    .mockResolvedValueOnce({ orders: [] });
  function open(failure = '') {
    vi.mocked(useState)
      .mockReturnValueOnce([true, update])
      .mockReturnValueOnce([0, update])
      .mockReturnValueOnce([null, update])
      .mockReturnValueOnce([failure, update]);
    return buttons(ShippingOrders({ api, t, locale: 'pl' }));
  }
  const first = open();
  const close = mount();
  first[t.shipping.orders]!();
  close();
  open();
  mount();
  await tick();
  expect(update).toHaveBeenCalledWith(t.error.network);
  const retry = open(t.error.network)[t.retry]!;
  retry();
  retry();
  expect(update).toHaveBeenLastCalledWith(1);
  mount();
  await tick();
  expect(load).toHaveBeenCalledTimes(3);
  expect(update).toHaveBeenLastCalledWith([]);
  late.resolve({ orders: [order] });
  await tick();
  expect(update).not.toHaveBeenCalledWith([order]);
});

it('offers guest refresh only while a salon has an active order with a status token', () => {
  const cancelled = { ...order, status: 'cancelled', statusToken: 'one' };
  const second = { ...order, id: 'b', locationId: 'other', statusToken: 'two' };
  vi.mocked(useState).mockReturnValueOnce([[cancelled, second], update]);
  const mixed = useMarketOrders(false, t);
  expect(mixed.count).toBe(1);
  expect(mixed.refresh).toBeDefined();
  vi.mocked(useState).mockReturnValueOnce([
    [cancelled, { ...second, status: 'delivered' }],
    update,
  ]);
  const closed = useMarketOrders(false, t);
  expect(closed.count).toBe(0);
  expect(closed.refresh).toBeUndefined();
});

it('opens directions once per attempt and lets the client retry after failure', async () => {
  const opening = Promise.withResolvers<void>();
  const open = vi
    .spyOn(Linking, 'openURL')
    .mockReturnValueOnce(opening.promise)
    .mockResolvedValue(undefined);
  const element = OrderTicket({
    order: { ...order, salonAddress: 'Polna 2' },
    t,
    locale: 'pl',
    signedIn: true,
    onChange,
  });
  const render = element.type as (props: unknown) => ReactElement;
  const route = buttons(render(element.props))[w.route]!;
  route();
  route();
  expect(open).toHaveBeenCalledTimes(1);
  opening.reject(new Error());
  await tick();
  await route();
  expect(open).toHaveBeenCalledTimes(2);
  open.mockRestore();
});

it('does not announce an old empty shipping list when refresh fails', () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.mocked(useState)
    .mockReturnValueOnce([true, update])
    .mockReturnValueOnce([1, update])
    .mockReturnValueOnce([[], update])
    .mockReturnValueOnce([t.error.network, update])
    .mockReturnValueOnce([{ api, session: api.sessionId, attempt: 0, until: 0 }, update]);
  const view = ShippingOrders({ api, t, locale: 'pl' });
  function messages(node: unknown): string[] {
    if (Array.isArray(node)) return node.flatMap(messages);
    if (isValidElement<{ children?: unknown }>(node)) return messages(node.props.children);
    return typeof node === 'string' ? [node] : [];
  }
  expect(messages(view)).toContain(t.error.network);
  expect(messages(view)).not.toContain(t.shipping.empty);
  expect(buttons(view)[t.retry]).toBeDefined();
});
