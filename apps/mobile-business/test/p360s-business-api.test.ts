import { describe, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';

async function signedIn() {
  const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  let saved: string | null = 'original';
  const set = vi.fn(async (value: string | null) => {
    saved = value;
  });
  const api = new BusinessApi('https://api.test', { get: async () => saved, set }, fetchFn);
  fetchFn.mockResolvedValueOnce(Response.json({ accessToken: 'current' }));
  expect(await api.restore()).toBe(true);
  fetchFn.mockClear();
  return { api, fetchFn, set };
}

describe('BusinessApi session boundaries', () => {
  it.each([new TypeError('Network request failed'), new DOMException('Timed out', 'TimeoutError')])(
    'forgets the local session when logout fails with %s',
    async (error) => {
      const { api, fetchFn, set } = await signedIn();
      fetchFn.mockRejectedValueOnce(error);

      await api.signOut();

      expect(api.signedIn).toBe(false);
      expect(set).toHaveBeenCalledWith(null);
      await expect(api.restore()).resolves.toBe(false);
      expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(['https://api.test/v1/auth/logout']);
    },
  );

  it.each([
    [null, 204, 'Invalid JSON response'],
    ['{"refreshToken":"replacement"}', 200, 'Invalid session response'],
    ['{"accessToken":"other","refreshToken":"  "}', 200, 'Invalid session response'],
  ] as const)(
    'keeps the active account when code verification returns %s',
    async (body, status, message) => {
      const { api, fetchFn, set } = await signedIn();
      fetchFn
        .mockResolvedValueOnce(new Response(body, { status }))
        .mockResolvedValueOnce(Response.json([]));

      await expect(
        api.verifyCode({ email: 'other@example.test' }, '123456', 'pl'),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status,
        message,
      });

      expect(set).not.toHaveBeenCalled();
      await expect(api.locations('org')).resolves.toEqual([]);
      expect(fetchFn.mock.lastCall?.[1]?.headers).toMatchObject({
        authorization: 'Bearer current',
      });
    },
  );

  it.each([403, 409, 500])(
    'surfaces HTTP %i after renewal without a third write',
    async (status) => {
      const { api, fetchFn, set } = await signedIn();
      fetchFn
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(Response.json({ accessToken: 'new', refreshToken: 'rotated' }))
        .mockResolvedValueOnce(Response.json({ error: { code: 'UPDATE_FAILED' } }, { status }));

      await expect(api.updateOrganization('org', { name: 'Salon' })).rejects.toMatchObject({
        status,
        code: 'UPDATE_FAILED',
        message: `HTTP ${status}`,
      });

      expect(fetchFn.mock.calls.map(([, init]) => init?.method)).toEqual([
        'PATCH',
        'POST',
        'PATCH',
      ]);
      expect(fetchFn.mock.lastCall?.[1]?.headers).toMatchObject({ authorization: 'Bearer new' });
      expect(set).toHaveBeenCalledWith('rotated');
      expect(api.signedIn).toBe(true);
    },
  );

  it('prefers cancellation over a late 401 without starting renewal', async () => {
    const { api, fetchFn, set } = await signedIn();
    const pending = Promise.withResolvers<Response>();
    fetchFn.mockReturnValueOnce(pending.promise);
    const controller = new AbortController();
    const read = api.myAnalysis('org', 'salon', undefined, controller.signal);
    expect(fetchFn.mock.lastCall?.[1]?.signal).toBe(controller.signal);

    controller.abort(new Error('Screen closed'));
    pending.resolve(new Response(null, { status: 401 }));

    await expect(read).rejects.toBe(controller.signal.reason);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    expect(api.signedIn).toBe(true);
  });
});
