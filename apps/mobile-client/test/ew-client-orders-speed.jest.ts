import { afterEach, expect, it, jest } from '@jest/globals';
import { tokenStore } from '../src/storage';
import { invalidateOrders, marketOrders, type Ticket } from '../src/screens/pickupOrder';
import { orderFreshMs, reuseOrders } from '../src/screens/ShippingOrders';
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/config', () => ({ API_URL: '' }));
jest.mock('../src/storage', () => ({ tokenStore: { get: jest.fn() } }));

afterEach(() => {
  invalidateOrders();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('shares a fresh list only within a session and bypasses it for explicit reads', async () => {
  jest.useFakeTimers();
  const session = jest.mocked(tokenStore.get).mockResolvedValue('first');
  const get = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ orders: [{ id: 'order', items: [] }] }));
  const read = (fresh = true) =>
    marketOrders(new AbortController().signal, { ttl: orderFreshMs, force: !fresh });
  const first = await read();
  expect((await read()).orders).toBe(first.orders);
  expect(get).toHaveBeenCalledTimes(1);
  await read(false);
  expect(get).toHaveBeenCalledTimes(2);
  jest.advanceTimersByTime(orderFreshMs);
  await read();
  expect(get).toHaveBeenCalledTimes(3);
  session.mockResolvedValue('second');
  await read();
  expect(get).toHaveBeenCalledTimes(4);
  invalidateOrders();
  await read();
  expect(get).toHaveBeenCalledTimes(5);
  await marketOrders(new AbortController().signal);
  expect(get).toHaveBeenCalledTimes(6);
});

it('never reuses a failed or aborted read', async () => {
  jest.mocked(tokenStore.get).mockResolvedValue('client');
  const get = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new TypeError())
    .mockImplementation(async () => Response.json({ orders: [] }));
  const request = new AbortController();
  await expect(marketOrders(request.signal, { ttl: orderFreshMs })).rejects.toThrow(TypeError);
  const late = marketOrders(request.signal, { ttl: orderFreshMs });
  request.abort();
  await late;
  await marketOrders(new AbortController().signal, { ttl: orderFreshMs });
  expect(get).toHaveBeenCalledTimes(3);
});

it('keeps 299 memoized rows stable after one status change and preserves ticket details', () => {
  const rows = Array.from(
    { length: 300 },
    (_, i) => ({ id: String(i), status: 'new', items: [{ name: 'Serum', quantity: 1 }] }) as Ticket,
  );
  expect(reuseOrders(rows, structuredClone(rows))).toBe(rows);
  const next = structuredClone(rows);
  next[42]!.status = 'accepted';
  const updated = reuseOrders(rows, next);
  expect(updated.filter((row, i) => row !== rows[i])).toEqual([next[42]]);
  const reordered = structuredClone(updated).reverse();
  reordered[0]!.items[0]!.quantity = 2;
  const result = reuseOrders(updated, reordered);
  expect(result[0]).toBe(reordered[0]);
  expect(result[1]).toBe(rows[298]);
});
