import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { formFailure, isCodeError } from '../src/errors';
import { DICTIONARIES } from '../src/i18n';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

const t = DICTIONARIES.ru;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('offers a retry only for the disconnected request when another is cancelled', async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const retryFirst = vi.fn();
  const retrySecond = vi.fn();
  const cancelled = withNetworkTimeout(first.promise).catch((error: unknown) =>
    formFailure(error, t, retryFirst),
  );
  const disconnected = withNetworkTimeout(second.promise).catch((error: unknown) =>
    formFailure(error, t, retrySecond),
  );

  first.reject(Object.assign(new TypeError('Cancelled'), { name: 'AbortError' }));
  await expect(cancelled).resolves.not.toHaveProperty('retry');
  expect(vi.getTimerCount()).toBe(1);

  await vi.advanceTimersByTimeAsync(29_999);
  second.reject(new TypeError('Connection lost'));
  await expect(disconnected).resolves.toEqual({ message: t.error.network, retry: retrySecond });
  expect(vi.getTimerCount()).toBe(0);
  expect(retryFirst).not.toHaveBeenCalled();
  expect(retrySecond).not.toHaveBeenCalled();
});

it('offers a retry when a server error reaches the deadline before the timer runs', async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const request = Promise.withResolvers<void>();
  const retry = vi.fn();
  const feedback = withNetworkTimeout(request.promise).catch((error: unknown) =>
    formFailure(error, t, retry),
  );

  clock.mockReturnValue(30_100);
  request.reject(new ApiError(404, 'Late response', 'UNKNOWN'));
  await expect(feedback).resolves.toEqual({ message: t.error.network, retry });
  expect(vi.getTimerCount()).toBe(0);
});

it.each([408, 502, 503, 504])('allows retry for an unknown code on HTTP %i', (status) => {
  const error = new ApiError(status, 'Internal detail', 'INVALID_CODE_V2');
  const retry = vi.fn();
  expect(isCodeError(error)).toBe(false);
  expect(formFailure(error, t, retry)).toEqual({ message: t.error.network, retry });
});

it.each([undefined, '', 'INVALID_CODE_V2'])(
  'uses a generic message on HTTP 500 with code %s',
  (code) => {
    const error = new ApiError(500, 'Internal detail', code);
    expect(isCodeError(error)).toBe(false);
    expect(formFailure(error, t, vi.fn())).toEqual({ message: t.error.generic });
  },
);
