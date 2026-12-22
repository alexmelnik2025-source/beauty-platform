import { describe, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { BusinessNetwork, OfflineError } from '../src/network';
import { reportCommissionApi } from '../src/reports';

function session(request: (url: string, init?: RequestInit) => Promise<Response>) {
  const network = new BusinessNetwork();
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    (url, init) =>
      url === '/v1/auth/refresh'
        ? Promise.resolve(Response.json({ accessToken: 'access', refreshToken: 'refresh' }))
        : request(url, init),
    undefined,
    network,
  );
  return { api, network };
}

describe('report reads', () => {
  it('propagates a final 401 without offering an offline retry', async () => {
    const read = vi.fn(async () => new Response('{}', { status: 401 }));
    const { api, network } = session(read);
    await expect(api.permissions('org')).rejects.toMatchObject({ status: 401 });
    expect(read).toHaveBeenCalledTimes(2);
    expect(network.snapshot()).toBeNull();
  });

  it.each(['visitsCsv', 'tillCsv', 'productsCsv', 'payoutCsv', 'stockHistoryCsv'] as const)(
    'retries the same %s after disconnection',
    async (kind) => {
      const read = vi
        .fn()
        .mockRejectedValueOnce(new TypeError())
        .mockResolvedValueOnce(new Response('data'));
      const { api, network } = session(read);
      const file = api[kind]('org', 'loc', '2026-01-01', '2026-02-01', 'pl');
      await vi.waitFor(() => expect(network.snapshot()?.retry).toBeDefined());
      network.snapshot()?.retry?.();
      expect((await file).csv).toBe('\uFEFFdata');
      expect(read).toHaveBeenCalledTimes(2);
      expect(read.mock.calls[0]).toEqual(read.mock.calls[1]);
      expect(network.snapshot()).toBeNull();
    },
  );
});

describe('commission response lost', () => {
  const change = { commissionPercent: 20, productCommissionPercent: 15 };
  it('reconciles legacy service rates with a one-day report after a lost response', async () => {
    const paths: string[] = [];
    const { api } = session(async (url, init) => {
      paths.push(url);
      if (init?.method === 'PUT') throw new TypeError();
      if (url.endsWith('/commissions'))
        return Response.json({ staff: [{ staffId: 'anna', commissionPercent: 50 }] });
      return Response.json({ staff: [{ id: 'anna', commissionPercent: 45.5 }] });
    });
    const scoped = reportCommissionApi(api, '2026-12-08');
    await scoped.commissions('org', 'loc');
    const save = () => scoped.setCommission('org', 'loc', 'anna', { commissionPercent: 45.5 });
    await expect(save()).rejects.toBeInstanceOf(OfflineError);
    await expect(save()).resolves.toMatchObject({
      staff: [{ staffId: 'anna', commissionPercent: 45.5 }],
    });
    expect(paths).toHaveLength(3);
    expect(paths[2]).toContain('/reports?from=2026-12-08&to=2026-12-08');
  });
  it.each([15, 10])(
    'checks both rates before resubmitting (stored product rate %i)',
    async (stored) => {
      const methods: string[] = [];
      const { api } = session(async (_url, init) => {
        methods.push(init!.method!);
        if (methods.length === 1) throw new TypeError();
        const productCommissionPercent = init?.method === 'GET' ? stored : 15;
        return Response.json({ staff: [{ staffId: 'anna', ...change, productCommissionPercent }] });
      });
      const save = reportCommissionApi(api, '2026-12-01').setCommission;
      const submit = () => save('org', 'loc', 'anna', change);
      await expect(submit()).rejects.toBeInstanceOf(OfflineError);
      await expect(submit()).resolves.toMatchObject({ staff: [change] });
      expect(methods).toEqual(stored === 15 ? ['PUT', 'GET'] : ['PUT', 'GET', 'PUT']);
    },
  );
});
