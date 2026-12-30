import { expect, it, vi } from 'vitest';
import { BusinessNetwork, OfflineError, readTimeout, screenRead } from '../src/network';

it('clears the busy notice when an in-flight retry is cancelled', async () => {
  const network = new BusinessNetwork();
  const controller = new AbortController();
  const pending = Promise.withResolvers<string>();
  const read = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockReturnValue(pending.promise);
  const result = network.send(read, true, controller.signal, '/clients');
  await Promise.resolve();
  const retry = network.snapshot()?.retry;
  retry?.();
  network.reconnect();
  retry?.();
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  expect(network.snapshot()?.retrying).toBe(true);
  controller.abort();
  pending.reject(controller.signal.reason);
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(network.snapshot()).toBeNull();
});

it('allows recovery without replaying a write that failed during a slow retry', async () => {
  const network = new BusinessNetwork();
  const pending = Promise.withResolvers<string>();
  const read = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockReturnValue(pending.promise);
  const result = network.send(read, true, undefined, '/clients');
  await Promise.resolve();
  network.reconnect();
  await Promise.resolve();
  const write = vi.fn().mockRejectedValue(new TypeError());
  await expect(network.send(write, false)).rejects.toBeInstanceOf(OfflineError);
  pending.resolve('clients');
  await expect(result).resolves.toBe('clients');
  expect(network.snapshot()).toEqual({});
  network.reconnect();
  expect(network.snapshot()).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it('restarts a timed-out screen only once even if the original response arrives late', async () => {
  const network = new BusinessNetwork();
  const pending = Promise.withResolvers<string>();
  const reload = vi.fn();
  const { signal } = screenRead(reload);
  const original = network.send(() => pending.promise, true, signal, '/clients');
  expect(readTimeout(signal)).toBeInstanceOf(OfflineError);
  const retry = network.snapshot()?.retry;
  pending.resolve('late');
  await expect(original).resolves.toBe('late');
  expect(network.snapshot()?.retry).toBe(retry);
  network.reconnect();
  retry?.();
  await Promise.resolve();
  expect(reload).toHaveBeenCalledTimes(1);
  await network.send(async () => 'fresh', true, undefined, '/clients');
  expect(network.snapshot()).toBeNull();
});

it('keeps a newer retry busy when a cancelled request finally resolves', async () => {
  const network = new BusinessNetwork();
  const controller = new AbortController();
  const slow = Promise.withResolvers<string>();
  const first = vi.fn().mockRejectedValueOnce(new TypeError()).mockReturnValue(slow.promise);
  const old = network.send(first, true, controller.signal, '/clients');
  await Promise.resolve();
  network.reconnect();
  await Promise.resolve();
  controller.abort();

  const fresh = Promise.withResolvers<string>();
  const second = vi.fn().mockRejectedValueOnce(new TypeError()).mockReturnValue(fresh.promise);
  const current = network.send(second, true, undefined, '/services');
  await Promise.resolve();
  network.reconnect();
  await Promise.resolve();
  slow.resolve('late');
  await old;
  expect(network.snapshot()?.retrying).toBe(true);
  fresh.resolve('services');
  await expect(current).resolves.toBe('services');
  expect(network.snapshot()).toBeNull();
});
