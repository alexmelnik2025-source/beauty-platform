import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';

const pl = { locale: 'pl' } as const;
const en = { locale: 'en' } as const;
const fetchMock = () => vi.fn<typeof fetch>();
const client = (request: typeof fetch) =>
  new ClientApi('https://api.test', { get: async () => null, set: async () => {} }, request);

afterEach(() => vi.useRealTimers());

it('reuses each public result for 30 seconds from completion and keys it by the full URL', async () => {
  vi.useFakeTimers();
  const request = fetchMock().mockImplementation(async (url) => Response.json({ url }));
  const api = client(request);
  const read = () =>
    Promise.all([
      api.directory({ q: 'barber', page: 1 }, pl),
      api.directory({ q: 'barber', page: 2 }, pl),
      api.directory({ nearSalon: 's' }, pl),
      api.salon('s', pl),
      api.freeToday('s', pl),
      api.freeToday('other', pl),
    ]);
  const loading = read();
  vi.advanceTimersByTime(5_000);
  const initial = await loading;
  expect(new Set(initial.map((value) => JSON.stringify(value))).size).toBe(6);
  vi.advanceTimersByTime(29_999);
  expect(await read()).toEqual(initial);
  expect(request).toHaveBeenCalledTimes(6);
  vi.advanceTimersByTime(1);
  await read();
  expect(request).toHaveBeenCalledTimes(12);
});

it('refreshes on retry and clears all discovery entries across language changes', async () => {
  const request = fetchMock();
  let version = 0;
  request.mockImplementation(async () => Response.json({ version: ++version }));
  const api = client(request);
  await api.salon('s', pl);
  await api.freeToday('s', pl);
  expect(await api.freeToday('s', { ...pl, refresh: true })).toEqual({ version: 3 });
  expect(await api.freeToday('s', pl)).toEqual({ version: 3 });
  await api.directory({}, en);
  expect(await api.salon('s', pl)).toEqual({ version: 5 });
  expect(await api.freeToday('s', pl)).toEqual({ version: 6 });
});

it('passes the signal to fetch and discards aborted, failed and superseded reads', async () => {
  const controller = new AbortController();
  const request = fetchMock();
  const api = client(request);
  let finish!: (value: Response) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = api.salon('s', { ...pl, signal: controller.signal });
  expect(request.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  controller.abort();
  finish(Response.json({ stale: true }));
  await expect(first).rejects.toThrow();
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(api.salon('s', pl)).rejects.toMatchObject({ status: 503 });

  request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const old = api.salon('s', pl);
  request.mockResolvedValueOnce(Response.json({ name: 'new' }));
  await api.salon('s', en);
  finish(Response.json({ name: 'old' }));
  await old;
  expect(await api.salon('s', en)).toEqual({ name: 'new' });
  await expect(api.salon('s', { ...en, signal: controller.signal })).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(4);
});
