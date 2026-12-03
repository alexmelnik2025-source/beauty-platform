import { afterEach, expect, it, vi } from 'vitest';
import { formFailure } from '../src/errors';
import { en } from '../src/locales/en';
import { searchShop } from '../src/shop';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['timeout', 'disconnect', 'abort'] as const)(
  'settles a shop read after %s between the headers and the end of the body',
  async (outcome) => {
    vi.useFakeTimers();
    const request = new AbortController();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const partial = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          body = controller;
          body.enqueue(new TextEncoder().encode('{"products":'));
        },
      }),
    );
    const page = { products: [], total: 0, page: 1, pageSize: 24 };
    const transport = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async (_url, init) => {
        init?.signal?.addEventListener('abort', () => body.error(request.signal.reason));
        return partial;
      })
      .mockResolvedValueOnce(Response.json(page));
    vi.stubGlobal('fetch', transport);
    const read = (signal: AbortSignal) =>
      searchShop('https://api.test', { get: vi.fn(), set: vi.fn() }, {}, signal);
    const retry = vi.fn(() => read(new AbortController().signal));
    const failed = read(request.signal).then(
      () => {
        throw new Error('Accepted an incomplete page');
      },
      (error: unknown) => ({ error, feedback: formFailure(error, en, retry) }),
    );

    await vi.advanceTimersByTimeAsync(29_999);
    expect(partial.bodyUsed).toBe(true);
    if (outcome === 'timeout') await vi.advanceTimersByTimeAsync(1);
    if (outcome === 'disconnect') body.error(new TypeError('Connection reset'));
    if (outcome === 'abort') request.abort();

    const { error, feedback } = await failed;
    expect(vi.getTimerCount()).toBe(0);
    expect(transport).toHaveBeenCalledTimes(1);
    if (outcome === 'abort') {
      expect(error).toBe(request.signal.reason);
      expect(feedback.retry).toBeUndefined();
    } else {
      expect(feedback.message).toBe(en.error.network);
      await expect(feedback.retry?.()).resolves.toEqual(page);
      if (outcome === 'timeout') {
        body.enqueue(new TextEncoder().encode('[{"id":"stale"}]}'));
        body.close();
        await vi.advanceTimersByTimeAsync(30_000);
      }
      expect(retry).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    }
  },
);
