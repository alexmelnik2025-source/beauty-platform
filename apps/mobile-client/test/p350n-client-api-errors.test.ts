import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

afterEach(() => {
  vi.useRealTimers();
});

function client() {
  const request = vi.fn<typeof fetch>();
  const set = vi.fn(async (_value: string | null) => {});
  const api = new ClientApi('https://api.test', { get: async () => null, set }, request);
  const signIn = async (token: string) => {
    request.mockResolvedValueOnce(Response.json({ token, person: { locale: 'en' } }));
    await api.verifyCode('anna@example.com', '123456', 'en');
  };
  return { api, request, set, signIn };
}

it('keeps the session offline and retries the same visit list only when asked', async () => {
  const { api, request, set, signIn } = client();
  await signIn('first');
  request.mockClear();
  const offline = new TypeError('Network request failed');
  request.mockRejectedValueOnce(offline).mockResolvedValueOnce(Response.json({ items: [] }));

  await expect(api.appointments('past')).rejects.toBe(offline);
  expect(request).toHaveBeenCalledTimes(1);
  expect(set.mock.calls).toEqual([['first']]);
  await expect(api.appointments('past')).resolves.toEqual({ items: [] });
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
});

it('forgets an expired login once and keeps the new login when another 401 arrives late', async () => {
  const { api, request, set, signIn } = client();
  await signIn('old');
  const late = Promise.withResolvers<Response>();
  request
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  const pending = api.me();
  const retry = () => api.appointments('upcoming');
  await expect(retry()).rejects.toMatchObject({ status: 401, message: 'HTTP 401' });
  expect(api.signedIn).toBe(false);
  await expect(retry()).rejects.toMatchObject({ status: 401 });
  expect(request).toHaveBeenCalledTimes(3);

  await signIn('new');
  late.resolve(new Response('{"error":', { status: 401 }));
  await expect(pending).rejects.toMatchObject({ status: 401 });
  expect(set.mock.calls).toEqual([['old'], [null], ['new']]);
  request.mockResolvedValueOnce(Response.json({ items: [] }));
  await expect(retry()).resolves.toEqual({ items: [] });
  expect(new Headers(request.mock.lastCall?.[1]?.headers).get('authorization')).toBe('Bearer new');
});

it('does not save a partial sign-in response and accepts a complete retry', async () => {
  const { api, request, set, signIn } = client();
  request.mockResolvedValueOnce(Response.json({ person: { locale: 'en' } }));
  await expect(api.verifyCode('anna@example.com', '123456', 'en')).rejects.toMatchObject({
    name: 'ApiError',
    status: 500,
  });
  expect(api.signedIn).toBe(false);
  expect(set).not.toHaveBeenCalled();
  await signIn('fresh');
  expect(set.mock.calls).toEqual([['fresh']]);
});

it('keeps the retried directory cached when a timed-out request fails late', async () => {
  vi.useFakeTimers();
  const { api, request } = client();
  const late = Promise.withResolvers<Response>();
  const fresh = { items: [{ slug: 'fresh' }] };
  request.mockReturnValueOnce(late.promise).mockResolvedValueOnce(Response.json(fresh));
  const read = () => api.directory({}, { locale: 'en' });
  const first = read();
  const timeout = expect(withNetworkTimeout(first)).rejects.toThrow('Network request timed out');
  await vi.advanceTimersByTimeAsync(30_000);
  await timeout;
  await expect(read()).resolves.toEqual(fresh);
  late.resolve(new Response('{"items":'));
  await expect(first).rejects.toBeInstanceOf(TypeError);
  await expect(read()).resolves.toEqual(fresh);
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  ['204', new Response(null, { status: 204 })],
  ['JSON null', Response.json(null)],
])(
  'rejects an empty directory response (%s) but caches a valid empty list on retry',
  async (_, response) => {
    const { api, request } = client();
    request.mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json({ items: [] }));
    const read = () => api.directory({}, { locale: 'en' });
    await expect(read()).rejects.toMatchObject({ name: 'ApiError', status: 502 });
    await expect(read()).resolves.toEqual({ items: [] });
    await expect(read()).resolves.toEqual({ items: [] });
    expect(request).toHaveBeenCalledTimes(2);
  },
);
