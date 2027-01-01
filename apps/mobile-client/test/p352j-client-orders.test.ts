import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { marketPrice } from '../src/shop';
import { MarketOrders, useMarketOrders, OrderTicket } from '../src/screens/MarketOrders';
import { CurrentOrder, PastOrder } from '../src/screens/OrderCards';
import { SalonShop } from '../src/screens/SalonShop';
import { marketWords } from '../src/screens/marketWords';
import { orderWords } from '../src/screens/orderWords';
import type { Ticket } from '../src/screens/pickupOrder';

type Children = { children: ReactNode };
const { press, button, text, view } = vi.hoisted(() => ({
  press: vi.fn(
    (
      p: Children & {
        accessibilityLabel: string;
        accessibilityRole: string;
        onPress: () => void;
        style: (state: { pressed: boolean }) => unknown;
      },
    ) => p.children,
  ),
  button: vi.fn((_p: { label: string; a11yLabel?: string; onPress: () => void }) => null),
  text: vi.fn((_p: Children & { role?: string; numberOfLines?: number }) => null),
  view: vi.fn((p: Children & { style?: unknown }) => p.children),
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: view,
  Text: text,
  ScrollView: view,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Pressable: press,
  Button: button,
  Heading: text,
  ErrorText: text,
  Card: view,
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));
vi.mock('../src/QrView', () => ({ QrView: () => null }));

const t = DICTIONARIES.pl;
const copy = { t, locale: 'pl' as const };
const w = orderWords.pl;
const request = vi.fn<typeof fetch>();
let root: Root;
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
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const product = {
  id: 'gel',
  name: 'Gel '.repeat(15).trim(),
  brand: null,
  category: null,
  description: null,
  catalogProductId: null,
  photoId: null,
  available: true,
  priceGrosze: 2500,
};
const price = marketPrice(2500, 'PLN', 'pl');
it('shows neither products nor a show-all button in an empty salon shop', async () => {
  await act(async () =>
    root.render(
      h(SalonShop, {
        ...copy,
        shop: { currency: 'PLN', fulfillment: [], products: [] },
        onOpen: vi.fn(),
      }),
    ),
  );
  expect(press).not.toHaveBeenCalled();
  expect(button).not.toHaveBeenCalled();
});

it('counts cards after grouping sizes and expands sold-out stock at 320 px and 200% text', async () => {
  const onOpen = vi.fn();
  const size = { ...product, catalogProductId: 'sizes', variantLabel: '100 ml' };
  const products = [
    { ...product, id: 'oil', name: 'Oil', brand: 'Studio', available: false },
    { ...size, id: 'small', variantLabel: '50 ml', available: false },
    size,
    ...Array.from({ length: 5 }, (_, i) => ({ ...product, id: String(i), name: 'Soap ' + i })),
  ];
  await act(async () =>
    root.render(
      h(SalonShop, {
        ...copy,
        shop: { currency: 'PLN', fulfillment: ['pickup_at_salon'], products },
        onOpen,
      }),
    ),
  );
  expect(press).toHaveBeenCalledTimes(6);
  const card = press.mock.calls[0]![0];
  expect(card.accessibilityRole).toBe('button');
  expect(card.accessibilityLabel).toBe([product.name, price].join(', '));
  expect(Object.assign({}, ...(card.style({ pressed: false }) as object[]))).toMatchObject({
    width: '100%',
  });
  expect(text.mock.calls.find(([p]) => p.children === product.name)?.[0]).toMatchObject({
    children: product.name,
    numberOfLines: undefined,
  });
  card.onPress();
  expect(onOpen).toHaveBeenCalledWith('gel');
  const all = button.mock.calls[0]![0];
  expect(all.a11yLabel).toBe(t.shop.title + ': ' + t.shop.all + ' (7)');
  button.mockClear();
  press.mockClear();
  await act(async () => all.onPress());
  expect(button).not.toHaveBeenCalled();
  expect(press).toHaveBeenCalledTimes(7);
  expect(press.mock.calls.at(-1)![0].accessibilityLabel).toBe(
    ['Oil', 'Studio', price, t.shop.soldOut].join(', '),
  );
});

const ticket = {
  id: 'abcd1234-rest',
  status: 'accepted',
  currency: 'PLN',
  totalGrosze: 2500,
  pickupAt: '2027-01-02T10:00:00Z',
  pickupTimezone: 'Europe/Warsaw',
  statusToken: 'guest',
  editToken: 'edit',
  salonName: 'Studio',
  items: [{ productId: null, name: 'Gel', quantity: 1, unitPriceGrosze: 2500 }],
} as Ticket;
const total = formatPrice(2500, 'PLN', 'pl');
it('keeps the collection code and stacks the stages when time zone and items are missing', async () => {
  const order = { ...ticket, pickupTimezone: undefined, items: [] };
  const onOpen = vi.fn();
  await act(async () => root.render(h(CurrentOrder, { ...copy, order, onOpen })));
  const card = press.mock.calls[0]![0];
  expect(card.accessibilityLabel).toBe(
    [w.collect, 'Studio', w.code + ' ABCD1234', total].join(', '),
  );
  expect(view.mock.calls.map(([p]) => p.style)).toContainEqual([
    expect.objectContaining({ flexDirection: 'row', gap: 5 }),
    expect.objectContaining({ flexDirection: 'column' }),
  ]);
  card.onPress();
  expect(onOpen).toHaveBeenCalledWith(order);
});

it('announces a cancelled parcel without a salon, date or product photo', async () => {
  const order = {
    ...ticket,
    status: 'cancelled' as const,
    salonName: undefined,
    pickupAt: undefined,
    createdAt: '',
  };
  const onOpen = vi.fn();
  await act(async () => root.render(h(PastOrder, { ...copy, order, onOpen })));
  const card = press.mock.calls[0]![0];
  expect(card.accessibilityLabel).toBe(
    [marketWords.pl.courier, t.shipping.cancelled, 'Gel × 1', total].join(', '),
  );
  card.onPress();
  expect(onOpen).toHaveBeenCalledWith(order);
});

it('keeps a guest pickup active on an unknown status and accepts a single retry to completion', async () => {
  let data!: ReturnType<typeof useMarketOrders>;
  function GuestOrders() {
    data = useMarketOrders(false, t);
    return h(MarketOrders, {
      ...copy,
      data,
      count: data.count,
      open: vi.fn(),
      back: vi.fn(),
      onOrders: vi.fn(),
      onCart: vi.fn(),
    });
  }
  await act(async () => root.render(h(GuestOrders)));
  expect(text.mock.calls.some(([p]) => p.role === 'status' && p.children === w.empty)).toBe(true);
  expect(data.refresh).toBeUndefined();
  await act(async () => data.update(ticket));
  request.mockResolvedValueOnce(Response.json({ status: 'awaiting_stock' }));
  await act(async () => data.refresh!(true));
  expect(data.failure).toBe(t.error.network);
  expect(data.rows).toEqual([ticket]);
  expect(data.count).toBe(1);
  const retry = button.mock.calls.at(-1)![0];
  expect(retry.label).toBe(t.retry);
  const response = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(response.promise);
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => response.resolve(Response.json({ status: 'delivered' })));
  expect(data.failure).toBe('');
  expect(data.count).toBe(0);
  expect(data.refresh).toBeUndefined();
  expect(data.rows).toEqual([{ ...ticket, status: 'delivered' }]);
});

it('ignores a late public status check after leaving an unconfirmed guest cancellation', async () => {
  const onChange = vi.fn(),
    onRefresh = vi.fn();
  const response = Promise.withResolvers<Response>();
  request.mockRejectedValueOnce(new TypeError()).mockReturnValueOnce(response.promise);
  await act(async () =>
    root.render(h(OrderTicket, { ...copy, order: ticket, signedIn: false, onChange, onRefresh })),
  );
  const tap = (label: string) => button.mock.calls.find(([p]) => p.label === label)![0].onPress();
  await act(async () => tap(w.cancel));
  await act(async () => {
    tap(w.confirm);
  });
  expect(request).toHaveBeenCalledTimes(2);
  const [url, init] = request.mock.calls[1]!;
  expect(url).toContain('/public/shop/orders/guest');
  expect(init?.signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(init?.signal?.aborted).toBe(true);
  await act(async () => response.resolve(Response.json({ status: 'cancelled' })));
  expect(onChange).not.toHaveBeenCalled();
  expect(onRefresh).not.toHaveBeenCalled();
});
