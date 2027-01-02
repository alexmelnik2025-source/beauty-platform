import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { BusinessNetwork, OfflineError, screenRead } from '../src/network';
import { settlementFailure } from '../src/settlement';
import { movementAppeared } from '../src/tillClose';

vi.mock('react-native', () => ({ StyleSheet: { create: Object }, Platform: { OS: 'web' } }));
vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('../src/FormScrollView', () => ({}));
vi.mock('../src/formFields', () => ({}));

const date = '2026-12-22';
function session(request: (url: string, init: RequestInit) => Promise<Response>) {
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
  return { api, network };
}

for (const resource of ['location', 'settlement', 'tillClose', 'tillCheck'] as const) {
  it(resource + ' ends a stalled read and offers one fresh read', async () => {
    const { dayRead } = await import('../src/screens/TillCloseSection');
    vi.useFakeTimers();
    try {
      const paths: string[] = [];
      const { api, network } = session(async (url, init) => {
        paths.push(url);
        expect(init.signal).toBeDefined();
        if (paths.length === 1) return new Promise<Response>(() => {});
        return Response.json({ date });
      });
      const read = (signal: AbortSignal) => {
        if (resource === 'location') return api.location('o', 'l', signal);
        if (resource === 'settlement') return api.settlement('o', 'l', date, undefined, signal);
        return api[resource]('o', 'l', date, signal);
      };
      let retried: Promise<unknown> | undefined;
      const controller = screenRead(() => {
        retried = read(new AbortController().signal);
      });
      const result = expect(
        dayRead<unknown>(controller.signal, read(controller.signal)),
      ).rejects.toBeInstanceOf(OfflineError);
      await vi.advanceTimersByTimeAsync(15000);
      await result;
      expect(paths).toHaveLength(1);
      const retry = network.snapshot()!.retry!;
      retry();
      retry();
      await Promise.resolve();
      await expect(retried).resolves.toEqual({ date });
      expect(paths).toEqual([paths[0], paths[0]]);
      expect(network.snapshot()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
}
for (const status of [401, 403]) {
  it('does not turn ' + status + ' into a network failure', async () => {
    const { api, network } = session(async () => new Response('{}', { status }));
    await expect(
      api.settlement('o', 'l', date, undefined, screenRead(() => {}).signal),
    ).rejects.toMatchObject({ status });
    expect(network.snapshot()).toBeNull();
  });
}

it('discards the previous date even when the transport ignores cancellation', async () => {
  const { dayRead } = await import('../src/screens/TillCloseSection');
  let release!: (response: Response) => void;
  let started!: () => void;
  const sent = new Promise<void>((resolve) => {
    started = resolve;
  });
  const { api, network } = session(async (url) => {
    if (url.endsWith(date)) return Response.json({ date });
    started();
    return new Promise<Response>((resolve) => {
      release = resolve;
    });
  });
  const old = screenRead(() => {});
  const previous = dayRead(old.signal, api.tillClose('o', 'l', '2026-12-21', old.signal));
  await sent;
  old.abort();
  await expect(previous).rejects.toThrow();
  const today = await api.tillClose('o', 'l', date);
  release(Response.json({ date: '2026-12-21' }));
  expect(today.date).toBe(date);
  expect(network.snapshot()).toBeNull();
});

for (const action of ['checkout', 'setPaid', 'closeTill', 'addTillMovement'] as const) {
  it(action + ' reconciles a lost response by reading without replaying the write', async () => {
    const { matchesClose } = await import('../src/screens/TillCloseSection');
    const methods: string[] = [];
    const movement = { date, kind: 'out' as const, amountGrosze: 1250, note: 'Tea' };
    const input = { cash: 1325, note: null, checked: false, fiscal: { totalGrosze: 10000 } };
    const { api, network } = session(async (_, init) => {
      methods.push(init.method!);
      if (init.method !== 'GET') throw new TypeError('connection reset');
      return Response.json({
        date,
        staff: [{ visits: [{ marked: true }] }],
        close: { countedCashGrosze: 1325, note: null, nonCashChecked: false, fiscal: input.fiscal },
        movements: [{ ...movement, id: 'new' }],
      });
    });
    const write = () => {
      switch (action) {
        case 'checkout':
          return api.checkout('o', 'l', 'one', 1, {
            method: 'cash',
            tipGrosze: 0,
            totalGrosze: 10000,
          });
        case 'setPaid':
          return api.setPaid('o', 'l', 'one', 1, true, 'cash');
        case 'closeTill':
          return api.closeTill('o', 'l', date, input.cash, null, false, input.fiscal);
        case 'addTillMovement':
          return api.addTillMovement('o', 'l', movement, 'till-move-02');
      }
    };
    await expect(write()).rejects.toBeInstanceOf(OfflineError);
    expect(network.snapshot()?.retry).toBeUndefined();
    if (action === 'checkout' || action === 'setPaid') {
      expect(settlementFailure(new OfflineError(), false)).toBe('refresh');
      expect((await api.settlement('o', 'l', date)).staff[0]?.visits[0]?.marked).toBe(true);
    } else {
      const view = await api.tillClose('o', 'l', date);
      if (action === 'closeTill') {
        expect(matchesClose(view.close, input)).toBe(true);
        expect(matchesClose(view.close, { ...input, cash: 1326 })).toBe(false);
        expect(matchesClose(view.close, { ...input, fiscal: { totalGrosze: 0 } })).toBe(false);
      } else {
        expect(movementAppeared(view.movements, { ...movement, ids: [] })).toBe(true);
        expect(movementAppeared(view.movements, { ...movement, ids: ['new'] })).toBe(false);
      }
    }
    expect(methods).toEqual([action === 'closeTill' ? 'PUT' : 'POST', 'GET']);
    expect(network.snapshot()).toBeNull();
  });
}
