import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi } from '../src/api';
import { ClientRead } from '../src/clients';
import { BusinessNetwork, OfflineError } from '../src/network';

afterEach(() => {
  vi.useRealTimers();
});

type Read = (api: BusinessApi, signal: AbortSignal) => Promise<unknown>;
const reads: [string, Read][] = [
  [
    'first page',
    (api, s) =>
      api.customers('org', 'Ewa', 50, 0, '', 0, false, 0, false, false, false, 0, 'name', s),
  ],
  [
    'more with filters',
    (api, s) =>
      api.customers('org', 'Ewa', 50, 30, 'VIP', 0, false, 0, false, false, false, 50, 'name', s),
  ],
  ['tags', (api, s) => api.customerTags('org', s)],
  ['segments', (api, s) => api.customerSegments('org', s)],
  ['card', (api, s) => api.customer('org', 'id', s)],
  ['loyalty', (api, s) => api.loyaltyAccount('org', 'id', s)],
  ['guard', (api, s) => api.guardClient('org', 'loc', 'id', s)],
  ['permissions', (api, s) => api.permissions('org', s)],
];

it.each(reads)('offers a bounded retry for %s with the same URL', async (_, read) => {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const calls: string[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => 'refresh', set: async () => undefined },
    async (url, init) => {
      if (url.endsWith('/auth/refresh'))
        return Response.json({ accessToken: 'access', refreshToken: 'refreshed', expiresIn: 900 });
      calls.push(url);
      signals.push(init?.signal);
      if (calls.length === 1) return new Promise<Response>(() => {});
      return Response.json({ id: 'current' });
    },
    undefined,
    network,
  );
  await api.restore();
  const apply = vi.fn();
  const fail = vi.fn();
  new ClientRead().run((signal) => read(api, signal), apply, fail);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(fail).toHaveBeenCalledWith(expect.any(OfflineError));
  expect(apply).not.toHaveBeenCalled();
  network.snapshot()!.retry!();
  await vi.advanceTimersByTimeAsync(0);
  expect(signals[0]?.aborted).toBe(true);
  expect(signals[1]?.aborted).toBe(false);
  expect(calls).toEqual([expect.any(String), calls[0]]);
  expect(apply).toHaveBeenCalledWith({ id: 'current' });
  expect(network.snapshot()).toBeNull();
});

it('allows a previous search to finish without applying its late result', async () => {
  vi.useFakeTimers();
  const slot = new ClientRead();
  const apply = vi.fn();
  let finish!: (value: string[]) => void;
  let original!: AbortSignal;
  slot.run(
    (signal) =>
      new Promise<string[]>((resolve) => {
        original = signal;
        finish = resolve;
      }),
    apply,
  );
  slot.run(async () => ['new'], apply);
  await vi.advanceTimersByTimeAsync(0);
  expect(original.aborted).toBe(false);
  finish(['old']);
  await vi.advanceTimersByTimeAsync(16_000);
  expect(apply.mock.calls).toEqual([[['new']]]);
});

it('drops the pending next page and its retry when the filter changes', async () => {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const pages = new ClientRead();
  const rows = ['first'];
  let finish!: (value: string) => void;
  const more = vi.fn((signal: AbortSignal) =>
    network.send(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      true,
      signal,
      'customers?offset=50',
    ),
  );
  pages.run(more, (row) => rows.push(row));
  await vi.advanceTimersByTimeAsync(15_000);
  const retry = network.snapshot()!.retry!;
  pages.run(
    async () => 'VIP',
    (row) => rows.splice(0, rows.length, row),
  );
  retry();
  finish('old');
  await vi.advanceTimersByTimeAsync(0);
  expect(more).toHaveBeenCalledTimes(1);
  expect(rows).toEqual(['VIP']);
  expect(network.snapshot()).toBeNull();
});

it.each([401, 403])('does not offer a network retry for HTTP %i', async (status) => {
  const network = new BusinessNetwork();
  const slot = new ClientRead();
  const denied = new ApiError(status, 'denied');
  await expect(
    slot.request(
      (signal) =>
        network.send(
          async () => {
            throw denied;
          },
          true,
          signal,
        ),
      vi.fn(),
    ),
  ).rejects.toBe(denied);
  expect(network.snapshot()).toBeNull();
});

it.each(['customer', 'guardClient'])(
  'limits the %s verification and cancels its retry on Back',
  async (resource) => {
    vi.useFakeTimers();
    const network = new BusinessNetwork();
    const slot = new ClientRead();
    const apply = vi.fn();
    const read = (signal: AbortSignal) =>
      network.send(() => new Promise<never>(() => {}), true, signal, resource);
    const check = slot.request(read, () => slot.run(read, apply));
    const failed = expect(check).rejects.toBeInstanceOf(OfflineError);
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    const retry = network.snapshot()!.retry!;
    slot.cancel();
    retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(network.snapshot()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(apply).not.toHaveBeenCalled();
  },
);
