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
