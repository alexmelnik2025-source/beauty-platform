import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { formFailure } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

const t = DICTIONARIES.pl;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each([
  ['unknown server code', new ApiError(500, 'Internal detail', 'UNRECOGNIZED')],
  ['empty error response', new ApiError(500, '')],
] as const)('drops the offline retry when the next request returns an %s', async (_, error) => {
  const request = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(
      new Error('fetch failed: The Internet connection appears to be offline.'),
    )
    .mockRejectedValueOnce(error);
  const retry = vi.fn(() => withNetworkTimeout(request()));
  const failure = await withNetworkTimeout(request()).catch((reason: unknown) =>
    formFailure(reason, t, retry),
  );
  expect(failure).toEqual({ message: t.error.network, retry });
  expect(request).toHaveBeenCalledTimes(1);

  const result = await retry().catch((reason: unknown) => formFailure(reason, t, retry));
  expect(result).toEqual({ message: t.error.generic });
  expect(request).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps an abort before the retry response distinct from the original timeout', async () => {
  const original = Promise.withResolvers<void>();
  const next = Promise.withResolvers<void>();
  const retry = vi.fn(() => withNetworkTimeout(next.promise));
  const pending = withNetworkTimeout(original.promise).catch((reason: unknown) =>
    formFailure(reason, t, retry),
  );
  vi.advanceTimersByTime(30_000);
  const failure = await pending;
  expect(failure).toEqual({ message: t.error.network, retry });

  const result = retry();
  original.resolve();
  await vi.advanceTimersByTimeAsync(29_999);
  const abort = new DOMException('Left screen', 'AbortError');
  next.reject(abort);
  await expect(result).rejects.toBe(abort);
  await expect(result.catch((reason: unknown) => formFailure(reason, t, retry))).resolves.toEqual({
    message: t.error.generic,
  });
  expect(retry).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('accepts an empty success just before the deadline without offering another retry', async () => {
  const request = Promise.withResolvers<void>();
  const onFailure = vi.fn();
  const result = withNetworkTimeout(request.promise).catch(onFailure);
  vi.advanceTimersByTime(29_999);
  request.resolve();
  await expect(result).resolves.toBeUndefined();
  expect(onFailure).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
