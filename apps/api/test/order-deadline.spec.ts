import { expect, it } from 'vitest';
import { expiresAt, orderAction } from '../src/shop/order-deadline';

const salon = { timezone: 'Europe/Warsaw', shopReservationDays: 3 };
const start = new Date('2027-03-26T10:01:02.345Z');
const courier = { createdAt: start, pickupAt: null, status: 'new', remindedFor: null } as const;
const pickup = { ...courier, pickupAt: start };
const due = new Date('2027-03-29T09:01:02.345Z');
const before = (date: Date) => new Date(date.getTime() - 1);

it.each(['new', 'accepted'] as const)(
  'reminds once on the last local day of a %s pickup',
  (status) => {
    const order = { ...pickup, status };
    const lastDay = new Date('2027-03-28T09:01:02.345Z');
    expect(orderAction(order, salon, before(lastDay))).toBeNull();
    expect(orderAction(order, salon, lastDay)).toEqual({
      kind: 'pickup',
      deadline: due,
      claim: due,
    });
    const reminded = { ...order, remindedFor: due };
    expect(orderAction(reminded, salon, before(due))).toBeNull();
    expect(orderAction(reminded, salon, due)).toEqual({ kind: 'cancel' });
    expect(orderAction(order, salon, due)).toEqual({ kind: 'cancel' });
  },
);

it('a changed pickup time gets its own deadline', () => {
  const moved = { ...pickup, pickupAt: due, remindedFor: due };
  expect(orderAction(moved, salon, due)).toBeNull();
  expect(orderAction(moved, salon, new Date('2027-03-31T09:01:02.345Z'))).toMatchObject({
    kind: 'pickup',
    deadline: new Date('2027-04-01T09:01:02.345Z'),
  });
});

it.each(['2027-03-27T12:00Z', '2027-10-30T12:00Z'])(
  'waits 24 elapsed hours for courier acceptance from %s',
  (date) => {
    const order = { ...courier, createdAt: new Date(date) };
    const tomorrow = new Date(Date.parse(date) + 86_400_000);
    expect(orderAction(order, salon, before(tomorrow))).toBeNull();
    expect(orderAction(order, salon, tomorrow)).toMatchObject({
      kind: 'courier',
      claim: order.createdAt,
    });
    const reminded = { ...order, remindedFor: order.createdAt };
    const end = new Date(expiresAt(order.createdAt, salon));
    expect(orderAction(reminded, salon, before(end))).toBeNull();
    expect(orderAction(reminded, salon, end)).toEqual({ kind: 'cancel' });
  },
);

it('cancels without a late reminder when the salon keeps orders for one day', () => {
  expect(
    orderAction(
      courier,
      { ...salon, shopReservationDays: 1 },
      new Date('2027-03-27T10:01:02.345Z'),
    ),
  ).toEqual({ kind: 'cancel' });
});

it.each(['accepted', 'shipped', 'delivered', 'cancelled'] as const)(
  'never expires a %s courier order',
  (status) => {
    expect(orderAction({ ...courier, status }, salon, due)).toBeNull();
  },
);
