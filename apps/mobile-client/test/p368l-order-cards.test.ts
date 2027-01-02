import { createElement as h, type ComponentProps } from 'react';
import { StyleSheet, type Text, type View } from 'react-native';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { ShippingOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { CurrentOrder, orderDay, orderGroups, pickupWhen } from '../src/screens/OrderCards';
import { orderWords } from '../src/screens/orderWords';

const { text, view } = vi.hoisted(() => ({
  text: vi.fn<(props: ComponentProps<typeof Text>) => void>(),
  view: vi.fn<(props: ComponentProps<typeof View>) => void>(),
}));
vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    Text: (props: ComponentProps<typeof Text>) => {
      text(props);
      return h(native.Text, props);
    },
    View: (props: ComponentProps<typeof View>) => {
      view(props);
      return h(native.View, props);
    },
  };
});
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/ShippingOrders', () => ({}));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/ui', async () => ({
  colors: {},
  useProductSurface: () => ({}),
  Pressable: (await import('react-native')).Pressable,
}));

afterEach(() => vi.restoreAllMocks());

const order: ShippingOrder = {
  id: 'abcd1234-rest',
  locationId: 'salon',
  status: 'accepted',
  createdAt: '2026-12-30T12:00:00Z',
  pickupAt: '2026-12-31T23:00:00Z',
  pickupTimezone: 'Europe/Warsaw',
  salonName: 'Studio'.repeat(12),
  name: 'Jan',
  email: null,
  phone: null,
  street: null,
  postalCode: null,
  city: null,
  country: 'PL',
  currency: 'PLN',
  paymentMethod: 'at_salon',
  shippingGrosze: 0,
  totalGrosze: 2500,
  carrier: null,
  trackingNumber: null,
  items: [{ productId: null, name: 'Gel', quantity: 1, unitPriceGrosze: 2500 }],
};

it.each([
  ['2026-12-31T22:59:59Z', '1 stycznia o 00:00'],
  ['2026-12-31T23:00:00Z', 'Dziś o 00:00'],
  ['2027-01-01T23:00:00Z', '1 stycznia o 00:00'],
])('labels midnight pickup relative to the Warsaw day at %s', (now, label) => {
  expect(pickupWhen(order, 'pl', Date.parse(now))).toBe(label);
});

it.each([
  ['2027-03-28T00:59:00Z', '01:59'],
  ['2027-03-28T01:00:00Z', '03:00'],
  ['2027-10-31T00:30:00Z', '02:30'],
  ['2027-10-31T01:30:00Z', '02:30'],
])('uses the salon clock across the DST gap and repeated hour at %s', (pickupAt, time) => {
  const now = Date.parse(pickupAt.slice(0, 10) + 'T12:00:00Z');
  expect(pickupWhen({ ...order, pickupAt }, 'pl', now)).toBe('Dziś o ' + time);
});

it('compares local years on either side of midnight even when both UTC dates match', () => {
  const now = Date.parse(order.pickupAt!);
  const dates = {
    ...order,
    cancelledAt: '2026-12-31T22:59:59Z',
    deliveredAt: '2026-12-31T23:01:00Z',
    pickupAt: '2026-12-30T18:00:00Z',
  };
  expect(orderDay({ ...dates, status: 'cancelled' }, 'pl', now)).toBe('31 grudnia 2026');
  expect(orderDay({ ...dates, status: 'delivered' }, 'pl', now)).toBe('1 stycznia');
});

it('ends the 23-hour Warsaw day at local midnight', () => {
  const now = Date.parse('2027-03-27T23:00:00Z');
  const finished = { ...order, status: 'delivered' as const };
  expect(orderDay({ ...finished, deliveredAt: '2027-03-28T21:59:59Z' }, 'pl', now)).toBe(
    '28 marca',
  );
  expect(orderDay({ ...finished, deliveredAt: '2027-03-28T22:00:00Z' }, 'pl', now)).toBe(
    '29 marca',
  );
});

it('keeps an unfamiliar status active and exposes pickup details at 320px with large text', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(order.pickupAt!));
  const pending = { ...order, status: 'awaiting_stock' as ShippingOrder['status'] };
  const past = { ...order, id: 'past', status: 'delivered' as const };
  expect(orderGroups([past, pending])).toEqual({ current: 1, rows: [pending, past] });
  const card = renderToStaticMarkup(
    h(CurrentOrder, { order: pending, locale: 'pl', t: DICTIONARIES.pl, onOpen: vi.fn() }),
  );
  expect(card).toContain(
    'aria-label="Dziś o 00:00, ' +
      order.salonName +
      ', Gel × 1, ' +
      orderWords.pl.code +
      ' ABCD1234, ',
  );
  expect(card).not.toContain('awaiting_stock');
  expect(card).not.toContain(orderWords.pl.collect);
  const salon = text.mock.calls.find(([props]) => props.children === order.salonName)?.[0];
  expect(salon?.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(salon?.style)).toMatchObject({ overflowWrap: 'anywhere' });
  const layouts = view.mock.calls.map(([props]) => StyleSheet.flatten(props.style));
  expect(layouts).toContainEqual(expect.objectContaining({ width: '100%' }));
  expect(layouts).toContainEqual(expect.objectContaining({ flexWrap: 'wrap' }));
});
