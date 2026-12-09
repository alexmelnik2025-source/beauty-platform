import { expect, it, jest } from '@jest/globals';
import { BusinessNetwork, OfflineError } from '../src/network';
import { errorText } from '../src/errors';
import { ApiError } from '../src/api';
import { pl } from '../src/locales/pl';

it('retries the latest interrupted read once and delivers the result to its caller', async () => {
  const network = new BusinessNetwork();
  const read = jest
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue('salon');
  const result = network.send(read, true);
  await Promise.resolve();
  const retry = network.snapshot()?.retry;
  expect(retry).toBeDefined();
  retry?.();
  retry?.();
  await expect(result).resolves.toBe('salon');
  expect(read).toHaveBeenCalledTimes(2);
  expect(network.snapshot()).toBeNull();
});

it('cancels a read when the screen aborts it', async () => {
  const network = new BusinessNetwork();
  const controller = new AbortController();
  const read = jest.fn<() => Promise<void>>().mockRejectedValue(new TypeError());
  const result = network.send(read, true, controller.signal);
  await Promise.resolve();
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(network.snapshot()).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it('reports failed writes once without replaying them or hiding API validation errors', async () => {
  const network = new BusinessNetwork();
  await expect(
    network.send(async () => {
      throw new TypeError();
    }, false),
  ).rejects.toBeInstanceOf(OfflineError);
  expect(network.snapshot()).toEqual({});
  expect(errorText(new OfflineError(), pl)).toBe('');
  expect(errorText(new ApiError(429, 'TOO_MANY_ATTEMPTS'), pl)).toBe(pl.error.tooMany);
  await network.send(async () => 'ok', true);
  expect(network.snapshot()).toBeNull();
});

it('keeps independent reads available after another resource succeeds and retries both once', async () => {
  const network = new BusinessNetwork();
  const first = jest
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue('first');
  const second = jest
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue('second');
  const a = network.send(first, true, undefined, '/first');
  await Promise.resolve();
  const stale = network.snapshot()?.retry;
  const b = network.send(second, true, undefined, '/second');
  await Promise.resolve();
  await network.send(async () => 'third', true, undefined, '/third');
  stale?.();
  expect(first).toHaveBeenCalledTimes(1);
  network.snapshot()?.retry?.();
  await expect(Promise.all([a, b])).resolves.toEqual(['first', 'second']);
  expect(network.snapshot()).toBeNull();
});

it('preserves a read when the same heading remounts and discards it on navigation', async () => {
  const network = new BusinessNetwork();
  const leave = network.enterScreen('Customers');
  const read = jest.fn<() => Promise<string>>().mockRejectedValue(new TypeError());
  const pending = network.send(read, true);
  await Promise.resolve();
  leave();
  const leaveAgain = network.enterScreen('Customers');
  await Promise.resolve();
  expect(network.snapshot()?.retry).toBeDefined();
  const retry = network.snapshot()?.retry;
  leaveAgain();
  network.enterScreen('Calendar');
  await expect(pending).rejects.toBeInstanceOf(OfflineError);
  retry?.();
  expect(network.snapshot()).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it('offers a retry when a new screen starts loading before it can show a heading', async () => {
  const network = new BusinessNetwork();
  const leave = network.enterScreen('Customers');
  leave();
  const read = jest
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue('Anna');
  const pending = network.send(read, true);
  await Promise.resolve();
  expect(network.snapshot()?.retry).toBeDefined();
  network.snapshot()?.retry?.();
  await expect(pending).resolves.toBe('Anna');
});
