import { afterEach, expect, it, vi } from 'vitest';
import {
  editPickup,
  invalidateOrders,
  marketOrders,
  orderPickup,
  pickupSchedule,
  refreshGuest,
  type Ticket,
} from '../src/screens/pickupOrder';

vi.mock('../src/config', () => ({ API_URL: '' }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));

const signal = new AbortController().signal;
const pickupAt = '2027-01-01T04:00:00Z';
const timezone = 'America/Halifax';
const body = { pickupAt, items: [{ productId: 'oil', quantity: 1 }] };
const order = {
  id: 'one',
  status: 'new',
  paymentMethod: 'at_salon',
  pickupAt,
  pickupTimezone: timezone,
  statusToken: 'read',
  editToken: 'edit',
  items: [{ ...body.items[0], name: 'Oil', unitPriceGrosze: 100 }],
  currency: 'CAD',
  totalGrosze: 100,
} as Ticket;

function respond(data: unknown, status = 200) {
  vi.stubGlobal('fetch', async () => Response.json(data, { status }));
}

afterEach(() => {
  invalidateOrders();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('matches midnight to the salon date across the year boundary', async () => {
  const days = [
    { date: '2026-12-31', slots: [{ time: '23:45', pickupAt: '2027-01-01T03:45:00Z' }] },
    { date: '2027-01-01', slots: [{ time: '00:00', pickupAt }] },
  ];
  respond({ timezone, days });
  await expect(pickupSchedule('studio', signal)).resolves.toEqual({ timezone, days });
  respond({ timezone: 'UTC', days });
  await expect(pickupSchedule('studio', signal)).rejects.toMatchObject({ status: 502 });
});

it.each([
  { date: '2027-02-29', slots: [] },
  { date: '2027-01-01', slots: [{ time: '00:00', pickupAt: '2027-01-01T04:00:59Z' }] },
])('rejects invalid schedule day or hidden seconds %#', async (day) => {
  respond({ timezone, days: [day] });
  await expect(pickupSchedule('studio', signal)).rejects.toMatchObject({ status: 502 });
});

it.each([
  null,
  {},
  { ...order, id: ' ' },
  { ...order, items: [null] },
  { ...order, items: [] },
  { ...order, pickupTimezone: 'Unknown/City' },
  { ...order, pickupAt: '2027-01-01T00:00:00' },
])('treats incomplete creation response %# as an uncertain write', async (data) => {
  respond(data);
  await expect(orderPickup('studio', body, 'key')).rejects.toThrow(SyntaxError);
});

it('preserves the server rejection when the pickup hold has expired', async () => {
  respond({ error: { code: 'INVALID_ORDER_STATUS' } }, 409);
  await expect(editPickup(order, { status: 'cancelled' }, signal)).rejects.toMatchObject({
    status: 409,
    code: 'INVALID_ORDER_STATUS',
  });
});

it.each([null, {}, order, { ...order, id: 'other', status: 'cancelled' }])(
  'requires confirmation of cancellation for the same order %#',
  async (data) => {
    respond(data);
    await expect(editPickup(order, { status: 'cancelled' }, signal)).rejects.toThrow(SyntaxError);
  },
);

it('compares instants on reschedule and retains guest access', async () => {
  const edit = { pickupAt: '2027-01-02T00:00:00-04:00' };
  respond({ status: 'new' });
  await expect(editPickup(order, edit, signal)).rejects.toThrow(SyntaxError);
  respond({ pickupAt: '2027-01-02T04:00:00Z' });
  await expect(editPickup(order, edit, signal)).resolves.toMatchObject({
    pickupAt: '2027-01-02T04:00:00Z',
    editToken: 'edit',
    statusToken: 'read',
  });
});

it.each([
  {},
  { status: 'cancelled', id: 'other' },
  { status: 'new', pickupAt: 'bad' },
  { status: 'new', pickupTimezone: 'Invalid/Zone' },
])('rejects unusable guest updates %#', async (data) => {
  respond(data);
  await expect(refreshGuest(order, signal)).rejects.toMatchObject({ status: 502 });
});

it('does not cache broken lines and expires the list exactly at its TTL across midnight', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(pickupAt) - 1000);
  const read = () => marketOrders(signal, { ttl: 1000 });
  respond({ orders: [{ ...order, items: [null] }] });
  await expect(read()).rejects.toMatchObject({ status: 502 });
  respond({ orders: [order] });
  await expect(read()).resolves.toEqual({ orders: [order] });
  respond({ orders: [{ ...order, status: 'cancelled' }] });
  vi.advanceTimersByTime(999);
  expect((await read()).orders[0]?.status).toBe('new');
  vi.advanceTimersByTime(1);
  expect((await read()).orders[0]?.status).toBe('cancelled');
});

it('keeps a confirmed guest ticket and accepts a status-only cancellation', async () => {
  respond(order);
  const created = await orderPickup('studio', body, 'key', {
    email: 'guest@example.com',
    code: '123456',
  });
  expect(created).toEqual(order);
  respond({ status: 'cancelled' });
  await expect(editPickup(created, { status: 'cancelled' }, signal)).resolves.toEqual({
    ...order,
    status: 'cancelled',
  });
});

it('allows a guest courier status update without a pickup time', async () => {
  const courier = {
    ...order,
    paymentMethod: 'cod' as const,
    pickupAt: undefined,
    pickupTimezone: undefined,
  };
  respond({ status: 'shipped' });
  await expect(refreshGuest(courier, signal)).resolves.toEqual({ ...courier, status: 'shipped' });
});
