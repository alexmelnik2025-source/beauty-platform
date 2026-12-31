import { afterEach, expect, it, vi } from 'vitest';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => disk.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    disk.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    disk.delete(key);
  },
}));

afterEach(() => {
  vi.useRealTimers();
  disk.clear();
});

it('lets a retry join a slow shared read without reviving the expired wait', async () => {
  vi.useFakeTimers();
  const read = Promise.withResolvers<string>();
  const first = withNetworkTimeout(read.promise);
  const expired = expect(first).rejects.toThrow('Network request timed out');
  await vi.advanceTimersByTimeAsync(30_000);
  await expired;

  const retry = withNetworkTimeout(read.promise);
  await vi.advanceTimersByTimeAsync(29_999);
  read.resolve('available');
  await expect(retry).resolves.toBe('available');
  expect(vi.getTimerCount()).toBe(0);
});

async function restart() {
  vi.resetModules();
  return (await import('../src/storage')).marketRequests;
}

const order = { personId: 'anna', key: 'order-1', version: 'v1', locale: 'pl' } as const;
const merge = {
  personId: 'anna',
  mergeId: 'merge-1',
  items: [{ marketOfferId: 'offer-1', quantity: 2 }],
};

it('restores both pending requests only for their owner and persists a separate clear', async () => {
  const initial = await restart();
  await initial.order.set(order);
  await initial.merge.set(merge);

  const reopened = await restart();
  expect(await reopened.order.get('other')).toBeUndefined();
  expect(await reopened.merge.get('other')).toBeUndefined();
  expect(await reopened.order.get('anna')).toEqual(order);
  expect(await reopened.merge.get('anna')).toEqual(merge);
  await reopened.order.set(null);

  const next = await restart();
  expect(await next.order.get('anna')).toBeUndefined();
  expect(await next.merge.get('anna')).toEqual(merge);
});

it('isolates a truncated merge and restores its replacement on the next launch', async () => {
  const initial = await restart();
  await initial.order.set(order);
  disk.set('beauty.market.merge', '{"personId":"anna","items":[');

  const reopened = await restart();
  expect(await reopened.merge.get('anna')).toBeUndefined();
  expect(await reopened.order.get('anna')).toEqual(order);
  await reopened.merge.set(merge);

  const next = await restart();
  expect(await next.merge.get('anna')).toEqual(merge);
  expect(await next.order.get('anna')).toEqual(order);
});
