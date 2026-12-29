import { afterEach, expect, it, vi } from 'vitest';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps the cancellation and the retry independent of a late response', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const first = Promise.withResolvers<string>();
  controller.signal.addEventListener('abort', () => first.reject(controller.signal.reason), {
    once: true,
  });
  const show = vi.fn();
  const cancelled = withNetworkTimeout(first.promise).then(show);
  const reason = new DOMException('Cancelled', 'AbortError');
  await vi.advanceTimersByTimeAsync(29_999);
  controller.abort(reason);
  await expect(cancelled).rejects.toBe(reason);
  expect(vi.getTimerCount()).toBe(0);

  const retry = Promise.withResolvers<string>();
  const result = withNetworkTimeout(retry.promise).then(show);
  first.resolve('stale');
  await vi.advanceTimersByTimeAsync(29_999);
  expect(show).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  retry.resolve('fresh');
  await result;
  expect(show.mock.calls).toEqual([['fresh']]);
  expect(vi.getTimerCount()).toBe(0);
});

it('expires a response exactly at the deadline even before the timer runs', async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(123);
  const request = Promise.withResolvers<string>();
  const result = withNetworkTimeout(request.promise);
  clock.mockReturnValue(30_123);
  request.resolve('late');
  await expect(result).rejects.toThrow('Network request timed out');
  expect(vi.getTimerCount()).toBe(0);
});
