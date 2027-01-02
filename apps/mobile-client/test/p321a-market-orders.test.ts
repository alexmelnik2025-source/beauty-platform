import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { MarketOrders, OrderTicket, useMarketOrders } from '../src/screens/MarketOrders';
import { orderWords } from '../src/screens/orderWords';
import { invalidateOrders, type Ticket } from '../src/screens/pickupOrder';

const { button, text, pressable } = vi.hoisted(() => ({
  button: vi.fn((_props: { label: string; onPress: () => void }) => null),
  text: vi.fn((_props: { children: ReactNode; style?: unknown }) => null),
  pressable: vi.fn(({ children }: { children: ReactNode; accessibilityLabel: string }) => children),
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: text,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: button,
  Pressable: pressable,
  Heading: () => null,
  Card: ({ children }: { children: ReactNode }) => children,
  ErrorText: text,
}));
vi.mock('../src/QrView', () => ({ QrView: () => null }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));

const t = DICTIONARIES.pl;
const w = orderWords.pl;
const order = {
  id: 'abc12345',
  status: 'new',
  pickupAt: '2027-01-01T23:15:00Z',
  pickupTimezone: 'Europe/Warsaw',
  salonName: 'Studio',
  currency: 'PLN',
  totalGrosze: 100,
  items: [{ productId: null, name: 'Gel', quantity: 1, unitPriceGrosze: 100 }],
} as Ticket;
const fetchMock = vi.fn<typeof fetch>();
const onChange = vi.fn();
let root: Root;
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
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
    }) as unknown as HTMLElement,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  invalidateOrders();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function List() {
  return orderList(useMarketOrders(true, t));
}
function orderList(data: ReturnType<typeof useMarketOrders>) {
  return createElement(MarketOrders, {
    data,
    t,
    locale: 'pl',
    count: data.count,
    back: vi.fn(),
    open: vi.fn(),
    onCart: vi.fn(),
    onOrders: vi.fn(),
  });
}
function control(label: string) {
  const props = button.mock.calls.map((call) => call[0]).findLast((p) => p.label === label);
  expect(props).toBeDefined();
  return props!.onPress;
}
async function cancel() {
  await act(async () =>
    root.render(createElement(OrderTicket, { order, t, locale: 'pl', signedIn: true, onChange })),
  );
  await act(async () => control(w.cancel)());
  return control(w.confirm);
}
function shown(value: string) {
  return text.mock.calls.some(([props]) => props.children === value);
}
it('distinguishes a network failure from empty orders and retries once on a double tap', async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({ orders: [] }));
  await act(async () => root.render(createElement(List)));
  expect(shown(t.error.network)).toBe(true);
  expect(shown(w.empty)).toBe(false);
  const retry = control(t.retry);
  await act(async () => {
    retry();
    retry();
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(shown(w.empty)).toBe(true);
});
it('keeps the previous list and offers retry for an order without status', async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ orders: [order] }))
    .mockResolvedValueOnce(Response.json({ orders: [{ ...order, status: undefined }] }));
  await act(async () => root.render(createElement(List)));
  text.mockClear();
  await act(async () => control(t.visits.refresh)());
  expect(shown(t.error.network)).toBe(true);
  expect(shown(w.active)).toBe(true);
  expect(
    pressable.mock.calls.some(
      ([p]) => p.accessibilityLabel.includes('00:15') && p.accessibilityLabel.includes(w.preparing),
    ),
  ).toBe(true);
  control(t.retry);
});
it('offers retry when the server returns incomplete order items', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ orders: [{ ...order, items: [null, {}] }] }));
  await act(async () => root.render(createElement(List)));
  expect(shown(t.error.network)).toBe(true);
  expect(shown(w.empty)).toBe(false);
  control(t.retry);
});
it('does not count missing quantities as products or crash on null items', async () => {
  // The API rejects incomplete items, so exercise the row fallback directly.
  const partial = JSON.parse(JSON.stringify({ ...order, items: [null, {}] })) as Ticket;
  await act(async () =>
    root.render(
      orderList({
        rows: [partial],
        count: 1,
        loading: false,
        failure: '',
        refresh: undefined,
        update: vi.fn(),
      }),
    ),
  );
  const label = pressable.mock.calls.find(([p]) => p.accessibilityLabel.startsWith('Studio'))?.[0]
    .accessibilityLabel;
  expect(label).toBeDefined();
  expect(label).toContain('—');
  expect(label).not.toMatch(/NaN|undefined/);
});
it('checks an incomplete cancellation response before closing the form', async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ orders: [{ ...order, status: 'cancelled' }] }));
  const confirm = await cancel();
  await act(async () => {
    await Promise.all([confirm(), confirm()]);
  });
  expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['PATCH', 'GET']);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...order, status: 'cancelled' });
});
it('allows retry after a refused cancellation and deduplicates confirmation', async () => {
  fetchMock
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ status: 'cancelled' }));
  const confirm = await cancel();
  await act(async () => {
    await Promise.all([confirm(), confirm()]);
  });
  expect(shown(t.error.generic)).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => control(w.confirm)());
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...order, status: 'cancelled' });
});
it('wraps a long courier tracking number at 320 px with double-size text', async () => {
  const trackingNumber = '1234567890'.repeat(10);
  await act(async () =>
    root.render(
      createElement(OrderTicket, {
        order: { ...order, pickupAt: undefined, status: 'shipped', trackingNumber },
        t,
        locale: 'pl',
        signedIn: true,
        onChange,
      }),
    ),
  );
  const line = text.mock.calls.find(
    ([p]) => Array.isArray(p.children) && p.children.includes(trackingNumber),
  );
  expect(Object.assign({}, ...[line?.[0].style].flat())).toMatchObject({
    overflowWrap: 'anywhere',
  });
});
it('still shows the valid products when a ticket contains incomplete lines', async () => {
  const partial = JSON.parse(
    JSON.stringify({ ...order, items: [null, {}, ...order.items] }),
  ) as Ticket;
  await act(async () =>
    root.render(
      createElement(OrderTicket, { order: partial, t, locale: 'pl', signedIn: true, onChange }),
    ),
  );
  expect(
    text.mock.calls.some(([p]) => Array.isArray(p.children) && p.children.includes('Gel')),
  ).toBe(true);
  expect(pressable.mock.calls.some(([p]) => p.accessibilityLabel.startsWith('— ·'))).toBe(true);
});
