import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { BusinessNetwork, OfflineError } from '../src/network';
import { checkServiceRead, PriceListReads, saveOrder } from '../src/services';

afterEach(() => {
  vi.useRealTimers();
});

async function session() {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const signals: AbortSignal[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      if (url.includes('/auth/code/verify')) return Response.json({ accessToken: 'token' });
      signals.push(init!.signal!);
      if (signals.length === 1) return new Promise<Response>(() => {});
      return Response.json(url.endsWith('staff-prices') ? { prices: [], durations: [] } : []);
    },
    undefined,
    network,
  );
  await api.verifyCode({ email: 'a@example.org' }, '123456', 'pl');
  return { api, network, signals };
}

it.each(['services', 'serviceCategories', 'staff', 'staffPrices'] as const)(
  'retries only the stalled %s through the banner',
  async (key) => {
    const { api, network, signals } = await session();
    const requests = new PriceListReads();
    const applied = vi.fn(),
      failed = vi.fn(),
      done = vi.fn();
    const run = (): void => {
      void requests.load(
        key,
        (signal) => api[key]('o', 'l', signal) as Promise<unknown>,
        run,
        applied,
        failed,
        done,
      );
    };
    run();
    await requests.load('other', async () => 42, vi.fn(), applied, failed, done);
    await vi.advanceTimersByTimeAsync(15000);
    expect(applied.mock.calls).toEqual([[42]]);
    expect(failed).toHaveBeenCalledWith(expect.any(OfflineError));
    expect(done).toHaveBeenCalledTimes(2);
    const retry = network.snapshot()?.retry;
    expect(retry).toBeDefined();
    retry?.();
    retry?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(applied).toHaveBeenCalledTimes(2);
    expect(network.snapshot()).toBeNull();
  },
);

it.each(['services', 'serviceCategories', 'staffPrices'] as const)(
  'ends a stalled %s verification without replaying a write',
  async (key) => {
    const { api, network, signals } = await session();
    const check = () =>
      checkServiceRead((signal) => api[key]('o', 'l', signal) as Promise<unknown>);
    const result = expect(check()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(15000);
    await result;
    expect(signals[0]?.aborted).toBe(true);
    expect(network.snapshot()).toBeNull();
    await expect(check()).resolves.toBeDefined();
    expect(signals).toHaveLength(2);
  },
);

it('ignores a late response and cleanup callbacks after leaving the screen', async () => {
  const requests = new PriceListReads();
  let resolve!: (value: string) => void;
  const late = new Promise<string>((finish) => {
    resolve = finish;
  });
  const update = vi.fn();
  const pending = requests.load('services', () => late, update, update, update, update);
  resolve('late');
  requests.clear();
  await pending;
  expect(update).not.toHaveBeenCalled();
});

it('checks a lost response and keeps empty categories in the confirmed order', async () => {
  const order = ['b', 'empty', 'a'];
  const write = vi.fn(async () => {
    throw new TypeError();
  });
  const read = vi.fn(async () => [...order]);
  await expect(
    saveOrder(
      () => order,
      write,
      read,
      (rows) => rows,
    ),
  ).resolves.toEqual(order);
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
});

it('coalesces moves during a lost PUT and reads before sending the final order', async () => {
  let desired = ['b', 'a', 'c'];
  const events: string[] = [];
  const result = saveOrder(
    () => desired,
    async (ids) => {
      events.push(ids.join(''));
      if (events.length === 1) throw new TypeError();
      return ids;
    },
    async () => {
      events.push('read');
      return ['b', 'a', 'c'];
    },
    (rows) => rows,
  );
  desired = ['b', 'c', 'a'];
  desired = ['c', 'b', 'a'];
  await expect(result).resolves.toEqual(desired);
  expect(events).toEqual(['bac', 'read', 'cba']);
});

it('never sends a stale order after concurrent deletion', async () => {
  let desired = ['b', 'a'];
  const write = vi.fn(async () => {
    throw new TypeError();
  });
  const result = saveOrder(
    () => desired,
    write,
    async () => ['b'],
    (rows) => rows,
  );
  desired = ['a', 'b'];
  await expect(result).rejects.toThrow();
  expect(write).toHaveBeenCalledTimes(1);
});
