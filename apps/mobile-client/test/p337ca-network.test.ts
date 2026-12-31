import { afterEach, expect, it, vi } from 'vitest';
import { withNetworkTimeout } from '../src/withNetworkTimeout';

afterEach(() => vi.useRealTimers());

it.each(['response', 'abort'])(
  'ignores a late %s while a retry has its own deadline',
  async (late) => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<string[]>();
    const show = vi.fn();
    const expired = withNetworkTimeout(first.promise).then(show);
    vi.advanceTimersByTime(30_000);
    await expect(expired).rejects.toThrow('Network request timed out');

    const retry = Promise.withResolvers<string[]>();
    const current = withNetworkTimeout(retry.promise).then(show);
    if (late === 'abort') first.reject(new DOMException('Left screen', 'AbortError'));
    else first.resolve(['old']);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(show).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    retry.resolve([]);
    await current;
    expect(show.mock.calls).toEqual([[[]]]);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('cancels the newer of two overlapping reads without moving the first deadline', async () => {
  vi.useFakeTimers();
  const first = withNetworkTimeout(new Promise<never>(() => {}));
  vi.advanceTimersByTime(10_000);
  const reason = new DOMException('Left screen', 'AbortError');
  await expect(withNetworkTimeout(Promise.reject(reason))).rejects.toBe(reason);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(20_000);
  await expect(first).rejects.toThrow('Network request timed out');
  expect(vi.getTimerCount()).toBe(0);
});
