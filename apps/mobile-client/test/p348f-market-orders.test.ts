import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { visitCopy } from '../src/locales/visitCopy';
import { MarketOrders, useMarketOrders } from '../src/screens/MarketOrders';
import { orderWords } from '../src/screens/orderWords';
import { invalidateOrders, type Ticket } from '../src/screens/pickupOrder';

type Children = { children: ReactNode };
const { text, pressable, button, remove } = vi.hoisted(() => ({
  text: vi.fn((_props: Children & { role?: string; style?: unknown }) => null),
  pressable: vi.fn(
    (
      props: Children & {
        accessibilityLabel: string;
        accessibilityRole: string;
        accessibilityState?: { selected: boolean };
        onPress: () => void;
      },
    ) => props.children,
  ),
  button: vi.fn((_props: { label: string; disabled?: boolean; onPress: () => void }) => null),
  remove: vi.fn(),
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: { addEventListener: () => ({ remove }) },
  View: ({ children }: Children) => children,
  ScrollView: ({ children }: Children) => children,
  Text: text,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: button,
  Pressable: pressable,
  Heading: () => null,
  ErrorText: text,
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));

const t = DICTIONARIES.pl;
const w = orderWords.pl;
const order = {
  id: 'pickup-1',
  status: 'accepted',
  pickupAt: '2027-01-02T10:00:00Z',
  pickupTimezone: 'Europe/Warsaw',
  salonName: 'Studio',
  currency: 'PLN',
  totalGrosze: 2500,
  items: [{ productId: 'gel', name: 'Gel', quantity: 1, unitPriceGrosze: 2500 }],
} as Ticket;
const cancelled: Ticket = { ...order, status: 'cancelled' };
const request = vi.fn<typeof fetch>();
const open = vi.fn();
let root: Root;
let data: ReturnType<typeof useMarketOrders>;

function List({ signedIn }: { signedIn: boolean }) {
  data = useMarketOrders(signedIn, t);
  return createElement(MarketOrders, {
    data,
    t,
    locale: 'pl',
    count: data.count,
    open,
    back: vi.fn(),
    onCart: vi.fn(),
    onOrders: vi.fn(),
  });
}

beforeEach(() => {
  vi.stubGlobal('fetch', request);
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

async function show(signedIn = true) {
  await act(async () => root.render(createElement(List, { signedIn })));
}

function lastButton() {
  return button.mock.calls.at(-1)![0];
}

it('announces empty orders only after loading and selects the zero-count tab', async () => {
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await show();
  const statuses = () =>
    text.mock.calls.filter(([p]) => p.role === 'status').map(([p]) => p.children);
  expect(new Set(statuses())).toEqual(new Set([t.loading]));
  expect(lastButton().disabled).toBe(true);
  text.mockClear();
  await act(async () => pending.resolve(Response.json({ orders: [] })));
  expect(statuses()).toEqual([w.empty]);
  expect(pressable.mock.calls.at(-1)![0]).toMatchObject({
    accessibilityRole: 'tab',
    accessibilityState: { selected: true },
    accessibilityLabel: visitCopy.pl.ordersTab + ' (0)',
  });
  expect(lastButton()).toMatchObject({ label: t.visits.refresh, disabled: false });
});

it('keeps cancelled pickups in history with a readable label and counts only active orders', async () => {
  const name = 'Studio'.repeat(30);
  const closed = { ...cancelled, salonName: name };
  request.mockResolvedValueOnce(Response.json({ orders: [closed, { ...order, id: 'pickup-2' }] }));
  await show();
  expect(data.count).toBe(1);
  expect(text.mock.calls.filter(([p]) => p.role === 'heading').map(([p]) => p.children)).toEqual([
    w.active,
    w.done,
  ]);
  const rows = pressable.mock.calls.map(([p]) => p).filter((p) => p.accessibilityRole === 'button');
  expect(rows).toHaveLength(2);
  expect(rows[0]!.accessibilityLabel).toContain(w.ready);
  expect(rows[1]!.accessibilityLabel).toContain(name);
  expect(rows[1]!.accessibilityLabel).toContain(t.shipping.cancelled);
  expect(text.mock.calls.find(([p]) => p.children === name)?.[0].style).toMatchObject({
    overflowWrap: 'anywhere',
  });
  rows[1]!.onPress();
  expect(open).toHaveBeenCalledWith(closed);
});

it.each([
  ['network failure', () => Promise.reject(new TypeError()), t.error.network],
  [
    'missing status',
    () =>
      Promise.resolve(
        Response.json({ orders: [cancelled, { ...order, id: 'other', status: undefined }] }),
      ),
    t.error.network,
  ],
] as const)(
  'retains the previous list after %s and accepts one retry for two taps',
  async (_, fail, message) => {
    const retryResponse = Promise.withResolvers<Response>();
    request
      .mockResolvedValueOnce(Response.json({ orders: [order] }))
      .mockImplementationOnce(fail)
      .mockReturnValueOnce(retryResponse.promise);
    await show();
    await act(async () => lastButton().onPress());
    expect(data.rows).toEqual([order]);
    expect(data.failure).toBe(message);
    expect(lastButton().label).toBe(t.retry);
    const retry = lastButton().onPress;
    await act(async () => {
      retry();
      retry();
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(data.loading).toBe(true);
    expect(data.failure).toBe('');
    await act(async () => retryResponse.resolve(Response.json({ orders: [cancelled] })));
    expect(data.rows).toEqual([cancelled]);
    expect(data.count).toBe(0);
    expect(lastButton()).toMatchObject({ label: t.visits.refresh, disabled: false });
  },
);

it('does not undo a local cancellation when the original list arrives late', async () => {
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await show();
  await act(async () => data.update(cancelled));
  await act(async () => pending.resolve(Response.json({ orders: [order] })));
  expect(data.rows).toEqual([cancelled]);
  expect(data.count).toBe(0);
  expect(data.loading).toBe(false);
});

it('ignores a signed-in response after sign-out', async () => {
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await show();
  await show(false);
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ orders: [order] })));
  expect(data).toMatchObject({
    rows: [],
    count: 0,
    failure: '',
    loading: false,
    refresh: undefined,
  });
});

it('aborts on leaving and never serves the late result from cache on return', async () => {
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({ orders: [] }));
  await show();
  await act(async () => root.render(null));
  expect(remove).toHaveBeenCalledOnce();
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ orders: [order] })));
  await show();
  expect(request).toHaveBeenCalledTimes(2);
  expect(data.rows).toEqual([]);
});
