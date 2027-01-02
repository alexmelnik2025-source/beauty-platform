import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

afterEach(() => {
  vi.useRealTimers();
});

async function signedInClient() {
  const request = vi.fn<typeof fetch>();
  const set = vi.fn<(value: string | null) => Promise<void>>().mockResolvedValue(undefined);
  const api = new ClientApi('https://api.test', { get: async () => 'saved', set }, request);
  request.mockResolvedValueOnce(Response.json({ locale: 'en' }));
  await api.restore();
  request.mockClear();
  return { api, request, set };
}

it('leaves an offline order for explicit retry with the original key and version', async () => {
  const { api, request } = await signedInClient();
  const offline = new TypeError('Network request failed');
  const placed = { order: { id: 'order-1' }, basket: { revision: 8 } };
  request.mockRejectedValueOnce(offline).mockResolvedValueOnce(Response.json(placed));
  const order = () => api.orderBasket('v7', 'pl', 'order-key');

  await expect(order()).rejects.toBe(offline);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(order()).resolves.toEqual(placed);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(request.mock.lastCall?.[1]).toMatchObject({
    method: 'POST',
    headers: { 'idempotency-key': 'order-key' },
    body: JSON.stringify({ version: 'v7', locale: 'pl' }),
  });
});

it('keeps the session for a cancelled read returning 401 after timeout but ends it for a live 401', async () => {
  vi.useFakeTimers();
  const { api, request, set } = await signedInClient();
  const late = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(late.promise);
  const controller = new AbortController();
  const pending = api.appointment('visit', controller.signal);
  expect(request.mock.lastCall?.[1]?.signal).toBe(controller.signal);
  const timeout = expect(withNetworkTimeout(pending)).rejects.toThrow('Network request timed out');
  await vi.advanceTimersByTimeAsync(30_000);
  await timeout;
  controller.abort();
  late.resolve(new Response(null, { status: 401 }));
  await expect(pending).rejects.toMatchObject({ status: 401 });
  expect(api.signedIn).toBe(true);
  expect(set).not.toHaveBeenCalled();

  request.mockResolvedValueOnce(Response.json({ error: { code: 'EXPIRED' } }, { status: 401 }));
  await expect(api.appointment('visit')).rejects.toMatchObject({ status: 401, code: 'EXPIRED' });
  expect(api.signedIn).toBe(false);
  expect(set.mock.calls).toEqual([[null]]);
});

it('returns both the conflict details and the current basket without replaying the edit', async () => {
  const { api, request } = await signedInClient();
  const basket = { revision: 4, items: [] };
  const error = { code: 'BASKET_CHANGED', message: 'Changed', details: { revision: 3 } };
  request.mockResolvedValueOnce(Response.json({ error, basket }, { status: 409 }));

  await expect(api.setBasketItem('oil', 2, 3)).rejects.toMatchObject({
    name: 'ApiError',
    status: 409,
    ...error,
    basket,
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(api.signedIn).toBe(true);
});

it('keeps HTTP 500 and usable details when the error code and message have invalid types', async () => {
  const { api, request, set } = await signedInClient();
  const details = [{ path: ['quantity'] }];
  request.mockResolvedValueOnce(
    Response.json({ error: { message: [], code: 401, details } }, { status: 500 }),
  );

  await expect(api.marketBasket()).rejects.toMatchObject({
    name: 'ApiError',
    status: 500,
    message: 'HTTP 500',
    code: undefined,
    details,
  });
  expect(set).not.toHaveBeenCalled();
  expect(api.signedIn).toBe(true);
});

it.each([
  ['empty', ''],
  ['truncated', '{"revision":4,"items":['],
])('rejects %s basket data returned with HTTP 200 and allows a fresh read', async (_, body) => {
  const { api, request } = await signedInClient();
  const basket = { revision: 5, items: [] };
  request.mockResolvedValueOnce(new Response(body)).mockResolvedValueOnce(Response.json(basket));

  await expect(api.marketBasket()).rejects.toMatchObject({
    name: 'TypeError',
    message: 'Incomplete JSON response',
  });
  await expect(api.marketBasket()).resolves.toEqual(basket);
  expect(request).toHaveBeenCalledTimes(2);
});
