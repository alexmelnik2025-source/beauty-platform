import { afterEach, expect, it, jest } from '@jest/globals';
import type { BusinessApi, CustomerDetail } from '../src/api';
import { BusinessNetwork } from '../src/network';
import { clientReads, loadClientCard } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

afterEach(() => {
  jest.useRealTimers();
});

it.each(['button', 'banner'])('retries only the failed detail via the %s', async (source) => {
  jest.useFakeTimers();
  const network = new BusinessNetwork();
  const detail = { id: 'a', version: 1 } as CustomerDetail;
  const fetch = jest
    .fn<() => Promise<CustomerDetail>>()
    .mockRejectedValueOnce(new Error('disconnected'))
    .mockResolvedValue(detail);
  const optional = {
    loyaltyAccount: jest.fn(async () => ({ balance: 0 })),
    guardClient: jest.fn(async () => ({ flagged: false })),
    customerTags: jest.fn(async () => ({ tags: [] })),
    permissions: jest.fn(async () => ({ me: { role: 'owner' } })),
  };
  const api = {
    ...optional,
    customer: (_org: string, _id: string, signal: AbortSignal) =>
      source === 'banner' ? network.send(fetch, true, signal, 'a') : fetch(),
  };
  const reads = clientReads(
    api as unknown as BusinessApi,
    { orgId: 'org', locationId: 'loc' } as SalonChoice,
  );
  let retry!: () => void;
  const client = jest.fn();
  const error = jest.fn();
  const close = loadClientCard(reads, 'a', 'owner', {
    registerRetry: (read) => {
      retry = read;
    },
    version: 1,
    client,
    error,
    start: jest.fn(),
    account: jest.fn(),
    guard: jest.fn(),
    labels: jest.fn(),
    rights: jest.fn(),
  });
  await jest.advanceTimersByTimeAsync(0);
  expect(error).toHaveBeenCalledTimes(1);
  expect(client).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(31000);
  if (source === 'banner') network.snapshot()!.retry!();
  else retry();
  await jest.advanceTimersByTimeAsync(0);
  expect(network.snapshot()).toBeNull();
  expect(client).toHaveBeenCalledWith(detail);
  expect(await reads.detail('a', undefined, 1)).toBe(detail);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const get of Object.values(optional)) expect(get).toHaveBeenCalledTimes(1);
  close();
});
