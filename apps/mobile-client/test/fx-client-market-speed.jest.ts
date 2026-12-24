import { expect, it, jest } from '@jest/globals';
import type { ClientApi, PublicLocation } from '../src/api';
import { readAddress } from '../src/screens/market/addressRead';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const address = { addressLine: 'Polna 2', city: 'Warszawa' } as PublicLocation;

it('shares a pending address across size changes and retries once after a lost connection', async () => {
  const first = Promise.withResolvers<PublicLocation>();
  const salon = jest
    .fn<ClientApi['salon']>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(address);
  const api = { salon } as unknown as ClientApi;
  const show = jest.fn();
  const close = readAddress(api, 'pl', 'park', show);
  close();
  const next = readAddress(api, 'pl', 'park', show);
  await flush();
  expect(salon).toHaveBeenCalledTimes(1);
  expect(salon.mock.calls[0]![1]?.signal?.aborted).toBe(false);
  first.reject(new TypeError('offline'));
  await flush();
  expect(show).not.toHaveBeenCalled();
  next();
  const stale = readAddress(api, 'pl', 'park', show);
  const current = readAddress(api, 'pl', 'park', show);
  stale();
  await flush();
  expect(salon).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenCalledTimes(1);
  expect(show).toHaveBeenCalledWith('Polna 2, Warszawa');
  current();
});

it('isolates locales and ignores a late address after the last reader leaves', async () => {
  const late = Promise.withResolvers<PublicLocation>();
  const salon = jest
    .fn<ClientApi['salon']>()
    .mockReturnValueOnce(late.promise)
    .mockResolvedValue(address);
  const api = { salon } as unknown as ClientApi;
  const show = jest.fn();
  const close = readAddress(api, 'pl', 'park', show);
  const other = readAddress(api, 'en', 'park', show);
  close();
  await flush();
  expect(salon).toHaveBeenCalledTimes(2);
  expect(salon.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  late.resolve(address);
  await flush();
  expect(show).toHaveBeenCalledTimes(1);
  other();
});
