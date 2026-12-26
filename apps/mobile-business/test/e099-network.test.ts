import { afterEach, expect, it, vi } from 'vitest';
import { BusinessNetwork, watchConnection } from '../src/network';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('resumes the interrupted read only after the native health check succeeds', async () => {
  vi.useFakeTimers();
  const probe = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', probe);
  const network = new BusinessNetwork();
  const read = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue('salons');
  const result = network.send(read, true);
  await Promise.resolve();
  const stop = watchConnection('https://api.example.com', network.reconnect);
  await vi.advanceTimersByTimeAsync(9000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(network.snapshot()?.retry).toBeDefined();
  await vi.advanceTimersByTimeAsync(12000);
  expect(probe).toHaveBeenCalledWith('https://api.example.com/v1/health', {
    signal: expect.any(AbortSignal),
  });
  expect(read).toHaveBeenCalledTimes(2);
  await expect(result).resolves.toBe('salons');
  expect(network.snapshot()).toBeNull();
  stop();
});

it('ignores a late health response after leaving the screen', async () => {
  vi.useFakeTimers();
  let resolve!: (response: { ok: boolean }) => void;
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const reconnect = vi.fn();
  const stop = watchConnection('', reconnect);
  await vi.advanceTimersByTimeAsync(3000);
  stop();
  resolve({ ok: true });
  await vi.runAllTimersAsync();
  expect(reconnect).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
