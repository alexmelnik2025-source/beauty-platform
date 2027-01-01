import { expect, it, jest } from '@jest/globals';
import type { ShippingOrder } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { orderDay, orderGroups, pickupWhen } from '../src/screens/OrderCards';
import { orderStages, orderWords } from '../src/screens/orderWords';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({ colors: {} }));
jest.mock('../src/screens/market/ProductCard', () => ({}));
jest.mock('../src/screens/ShippingOrders', () => ({}));
jest.mock('../src/screens/useLargeText', () => ({}));

const order = (fields: object) =>
  ({
    id: 'o',
    status: 'accepted',
    pickupAt: '2027-01-01T23:10:00.000Z',
    pickupTimezone: 'Europe/Warsaw',
    items: [],
    ...fields,
  }) as unknown as ShippingOrder;

it('says today by the day of the salon, not of the phone or UTC', () => {
  // 23:10 UTC on the 1st is ten past midnight on the 2nd in Warsaw.
  expect(pickupWhen(order({}), 'pl', Date.parse('2027-01-01T12:00:00Z'))).toBe(
    '2 stycznia o 00:10',
  );
  expect(pickupWhen(order({}), 'pl', Date.parse('2027-01-01T23:05:00Z'))).toBe('Dziś o 00:10');
});
it('says nothing about a parcel or a broken time', () => {
  for (const fields of [{ pickupAt: null }, { pickupTimezone: null }, { pickupAt: 'soon' }])
    expect(pickupWhen(order(fields), 'pl')).toBe('');
});
it('dates a finished order by its end, then by its pickup, and adds another year', () => {
  const now = Date.parse('2027-01-10T12:00:00Z');
  const dates = { createdAt: '2026-12-20T09:00:00Z', pickupAt: '2027-01-02T09:00:00Z' };
  const day = (fields: object) => orderDay(order({ ...dates, ...fields }), 'pl', now);
  expect(day({ status: 'cancelled', cancelledAt: '2026-12-24T09:00:00Z' })).toBe('24 grudnia 2026');
  expect(day({ status: 'delivered', deliveredAt: '2027-01-03T09:00:00Z' })).toBe('3 stycznia');
  expect(day({ status: 'delivered' })).toBe('2 stycznia');
  expect(day({ status: 'delivered', pickupAt: null })).toBe('20 grudnia 2026');
});
it('puts the current orders first and keeps the order inside each group', () => {
  const orders = ['cancelled', 'new', 'delivered', 'shipped'].map((status) =>
    order({ id: status, status }),
  );
  const { rows, current } = orderGroups(orders);
  expect(rows.map((row) => row.id)).toEqual(['new', 'shipped', 'cancelled', 'delivered']);
  expect(current).toBe(2);
});
it.each(LOCALES)('names three different stages for pickup and parcel in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const stages = (status: ShippingOrder['status'], pickupAt: string | undefined) =>
    orderStages({ status, pickupAt }, locale, t);
  for (const pickupAt of ['2027-01-01T10:00:00Z', undefined]) {
    const { labels } = stages('new', pickupAt);
    expect(new Set(labels).size).toBe(3);
    expect(labels[0]).toBe(orderWords[locale].placed);
    expect(stages('new', pickupAt).step).toBe(0);
    expect(stages('delivered', pickupAt).step).toBe(2);
  }
  expect(stages('accepted', '2027-01-01T10:00:00Z').step).toBe(1);
  expect(stages('accepted', undefined).step).toBe(0);
  expect(stages('shipped', undefined).step).toBe(1);
});
