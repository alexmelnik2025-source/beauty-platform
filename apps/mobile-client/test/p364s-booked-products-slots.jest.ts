import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text, View, type GestureResponderEvent } from 'react-native';
import { ClientApi, type Slot, type VisitProducts } from '../src/api';
import { formatPrice } from '../src/format';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { BookedProducts } from '../src/screens/booking/BookedProducts';
import { bookingDoneWords } from '../src/screens/booking/bookingDoneWords';
import { SlotList } from '../src/screens/booking/SlotList';

jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: jest.fn(children),
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    StyleSheet: { create: (styles: unknown) => styles },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  };
});
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({ useVisitQuantity: () => ({}) }));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function render(node: ReactNode) {
  jest.mocked(Pressable).mockClear();
  jest.mocked(Text).mockClear();
  jest.mocked(View).mockClear();
  await act(async () => root.render(node));
}
const buttons = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
const texts = () => jest.mocked(Text).mock.calls.map(([p]) => p);
const views = () => jest.mocked(View).mock.calls.map(([p]) => p);
const common = { locale: 'pl', t, currency: 'PLN' } as const;

it('keeps the last five-minute slot and the next midnight distinct across New Year at 320px', async () => {
  const slots: Slot[] = Array.from({ length: 289 }, (_, i) => {
    const local = new Date(Date.UTC(2026, 11, 31, 0, i * 5));
    const iso = local.toISOString();
    return {
      date: iso.slice(0, 10),
      time: iso.slice(11, 16),
      start: new Date(local.getTime() - 3600000).toISOString(),
      staffIds: ['a', 'b'],
      discountPercent: i === 288 ? 25 : null,
    };
  });
  const pickTime = jest.fn();
  const slotPrices = new Map([
    ['a', 8000],
    ['b', 8000],
  ]);
  const last = slots[287]!;
  const midnight = slots[288]!;
  const list = (times: Slot[], holdingSlot: Slot | null) =>
    h(SlotList, { ...common, slots: times, holdingSlot, pickTime, slotPrices, busy: false });
  await render(list(slots.slice(0, -1), last));
  expect(buttons().map((b) => b.accessibilityLabel)).toEqual(slots.slice(0, -1).map((s) => s.time));
  expect(
    buttons()
      .filter((b) => b.accessibilityState?.selected)
      .map((b) => b.accessibilityLabel),
  ).toEqual(['23:55']);
  buttons().at(-1)!.onPress!({} as GestureResponderEvent);
  await render(list([], last));
  expect(views().filter((v) => v.role === 'group')).toHaveLength(0);
  expect(buttons()).toHaveLength(0);

  await render(list([midnight], last));
  expect(views().filter((v) => v.role === 'group')).toMatchObject([
    { accessibilityLabel: t.book.morning },
  ]);
  expect(buttons()).toMatchObject([
    {
      accessibilityRole: 'button',
      accessibilityLabel: `00:00 · ${t.visit.price} ${formatPrice(8000, 'PLN', 'pl')} · ${t.visit.discount} −25%`,
      accessibilityState: { selected: false, disabled: false },
    },
  ]);
  expect(views().flatMap((v) => v.style)).toContainEqual({ width: '100%' });
  buttons()[0]!.onPress!({} as GestureResponderEvent);
  expect(pickTime.mock.calls).toEqual([[last], [midnight]]);
  expect(midnight.start).toBe('2026-12-31T23:00:00.000Z');
});

it('announces only missing pieces in a large order and clears the card on an empty visit', async () => {
  const client = new ClientApi('', { get: async () => null, set: async () => {} });
  const empty: VisitProducts = {
    currency: 'PLN',
    canChange: true,
    totalGrosze: 0,
    reservations: [],
    available: [],
  };
  const reservations: VisitProducts['reservations'] = Array.from({ length: 100 }, (_, i) => ({
    id: 'row-' + i,
    productId: 'p-' + i,
    name: 'Produkt ' + i,
    status: 'reserved',
    quantity: 1,
    unitPriceGrosze: 100,
    totalGrosze: 100,
    createdAt: '2026-12-31T23:00:00Z',
    photoId: null,
  }));
  const read = jest
    .spyOn(client, 'visitProducts')
    .mockResolvedValueOnce({ ...empty, reservations, totalGrosze: 10000 })
    .mockResolvedValueOnce(empty);
  const missingName = 'Odżywka do włosów farbowanych i zniszczonych';
  const props = {
    ...common,
    client,
    api: client,
    disabled: true,
    nameOf: (id: string) => (id === 'extra' ? missingName : undefined),
  };
  const chosen = [...reservations.map((r) => r.productId!), 'p-99', 'extra', 'extra'];
  await render(
    h(BookedProducts, {
      ...props,
      visitId: 'large',
      chosen,
      result: { confirmed: 100, unconfirmed: 3 },
    }),
  );
  expect(texts().filter((p) => p.role === 'heading')).toMatchObject([
    {
      'aria-level': 2,
      children: bookingDoneWords.pl.reserved,
    },
  ]);
  expect(
    texts()
      .filter((p) => Array.isArray(p.children))
      .map((p) => [p.children].flat().join('')),
  ).toEqual(reservations.map((r) => r.name + ' × 1'));
  const status = texts()
    .filter((p) => p.role === 'status')
    .at(-1);
  expect(status).toMatchObject({
    'aria-live': 'polite',
    children: fill(t.visitProducts.reserveUnconfirmed, {
      n: `3 (Produkt 99 × 1, ${missingName} × 2)`,
    }),
  });
  expect(status?.numberOfLines).toBeUndefined();
  expect(buttons()).toMatchObject([
    {
      accessibilityRole: 'button',
      accessibilityLabel: bookingDoneWords.pl.change,
      accessibilityState: { disabled: true },
    },
  ]);
  await render(h(BookedProducts, { ...props, visitId: 'empty', chosen: [], result: null }));
  expect(read).toHaveBeenCalledWith('empty');
  expect(views()).toHaveLength(0);
  expect(texts()).toHaveLength(0);
  expect(buttons()).toHaveLength(0);
});
