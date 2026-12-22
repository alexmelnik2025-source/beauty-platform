import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { BusinessNetwork, OfflineError, screenRead } from '../src/network';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({}));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/BusinessTabPager', () => ({}));

import { dayRead } from '../src/screens/TillCloseSection';
import { boundedRead } from '../src/screens/DayOverview';
import { dayActions } from '../src/screens/DayScreen';

const date = '2026-12-22';
afterEach(() => {
  vi.useRealTimers();
});

async function session(request: (url: string, init: RequestInit) => Promise<Response>) {
  const network = new BusinessNetwork();
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    (url, init) =>
      url === '/v1/auth/refresh'
        ? Promise.resolve(Response.json({ accessToken: 'token' }))
        : request(url, init!),
    undefined,
    network,
  );
  await api.restore();
  return { api, network };
}

for (const resource of [
  'permissions',
  'me',
  'staff',
  'calendar',
  'timeBlocks',
  'unreadNotifications',
  'tillClose',
  'services',
] as const) {
  it(resource + ' ends a stalled request and retries once from the banner', async () => {
    vi.useFakeTimers();
    const urls: string[] = [];
    const { api, network } = await session(async (url) => {
      urls.push(url);
      if (urls.length === 1) return new Promise<Response>(() => {});
      return Response.json({ date });
    });
    let retried: Promise<unknown> | undefined;
    function read(): Promise<unknown> {
      const { signal } = screenRead(() => {
        retried = read();
      });
      switch (resource) {
        case 'permissions':
          return dayRead(signal, api.permissions('o', signal));
        case 'calendar':
          return dayRead(signal, api.calendar('o', 'l', date, signal));
        case 'tillClose':
          return dayRead(signal, api.tillClose('o', 'l', date, signal));
        case 'timeBlocks':
          return boundedRead(network, signal, () => api.timeBlocks('o', 'l', date));
        case 'staff':
          return boundedRead(network, signal, () => api.staff('o', 'l'));
        case 'services':
          return boundedRead(network, signal, () => api.services('o', 'l'));
        case 'me':
          return boundedRead(network, signal, () => api.me());
        case 'unreadNotifications':
          return boundedRead(network, signal, () => api.unreadNotifications());
      }
    }
    const stalled = expect(read()).rejects.toBeInstanceOf(OfflineError);
    await vi.advanceTimersByTimeAsync(15000);
    await stalled;
    const retry = network.snapshot()!.retry!;
    retry();
    retry();
    await Promise.resolve();
    await expect(retried).resolves.toEqual({ date });
    expect(urls).toEqual([urls[0], urls[0]]);
    expect(network.snapshot()).toBeNull();
  });
}

for (const status of [401, 403]) {
  it('keeps ' + status + ' out of the offline banner', async () => {
    const { api, network } = await session(async () => Response.json({}, { status }));
    await expect(api.tillClose('o', 'l', date, screenRead(() => {}).signal)).rejects.toMatchObject({
      status,
    });
    await expect(api.unreadNotifications()).rejects.toMatchObject({ status });
    expect(network.snapshot()).toBeNull();
  });
}

it('discards the old calendar and blocks when transport ignores abort', async () => {
  const late: Array<() => void> = [];
  const { api, network } = await session(async (url) =>
    url.endsWith(date)
      ? new Promise<Response>((resolve) => late.push(() => resolve(Response.json({ date }))))
      : Response.json({ date: '2026-12-23' }),
  );
  const day = screenRead(() => {}),
    blocks = screenRead(() => {});
  const old = Promise.allSettled([
    dayRead(day.signal, api.calendar('o', 'l', date, day.signal)),
    boundedRead(network, blocks.signal, () => api.timeBlocks('o', 'l', date)),
  ]);
  day.abort();
  blocks.abort();
  const next = await Promise.all([
    api.calendar('o', 'l', '2026-12-23'),
    api.timeBlocks('o', 'l', '2026-12-23'),
  ]);
  expect(late).toHaveLength(2);
  late.forEach((reply) => reply());
  expect((await old).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(next).toEqual([{ date: '2026-12-23' }, { date: '2026-12-23' }]);
  expect(network.snapshot()).toBeNull();
});

for (const action of ['changeReminder', 'removeTimeBlockSeries'] as const) {
  it(
    action + ' ignores a double tap and checks the day before repeating a lost write',
    async () => {
      const perform = dayActions();
      const methods: string[] = [];
      const { api } = await session(async (_, init) => {
        methods.push(init.method!);
        if (init.method === 'GET') return Response.json({ from: date, blocks: [] });
        throw new TypeError('lost reply');
      });
      const finish = vi.fn(async () => {});
      const tap = () =>
        perform(
          action === 'changeReminder' ? { date, staffId: 's' } : { seriesId: 'id' },
          () => api.calendar('o', 'l', date),
          () =>
            action === 'changeReminder'
              ? api.changeReminder('o', 'l', date, 's', 'snooze')
              : api.removeTimeBlockSeries('o', 'l', 'id'),
          finish,
        );
      const first = tap();
      await tap();
      await expect(first).rejects.toBeInstanceOf(OfflineError);
      await tap();
      expect(methods).toEqual([action === 'changeReminder' ? 'PUT' : 'DELETE', 'GET']);
      expect(finish).toHaveBeenCalledTimes(1);
    },
  );
}

it('keeps a failed check safe and allows an explicit retry when the series is still present', async () => {
  const perform = dayActions();
  let checks = 0;
  let writes = 0;
  const { api } = await session(async (_, init) => {
    if (init.method === 'GET') {
      if (++checks === 1) return Response.json({}, { status: 403 });
      return Response.json({ from: date, blocks: [{ seriesId: 'id', deleted: false }] });
    }
    if (++writes === 1) throw new TypeError('lost reply');
    return new Response(null, { status: 204 });
  });
  const tap = () =>
    perform(
      { seriesId: 'id' },
      () => api.calendar('o', 'l', date),
      () => api.removeTimeBlockSeries('o', 'l', 'id'),
      async () => {},
    );
  await expect(tap()).rejects.toBeInstanceOf(OfflineError);
  await expect(tap()).rejects.toMatchObject({ status: 403 });
  expect(writes).toBe(1);
  await tap();
  expect(writes).toBe(2);
  expect(checks).toBe(2);
});
