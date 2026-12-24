import { afterEach, expect, it, jest } from '@jest/globals';
import type { BusinessApi, CustomerDetail } from '../src/api';
import { clientReads, loadClientCard } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

afterEach(() => {
  jest.useRealTimers();
});

function setup() {
  const api = {
    customer: jest.fn<BusinessApi['customer']>(),
    loyaltyAccount: jest.fn(async () => ({ balance: 1 })),
    guardClient: jest.fn(async () => ({ flagged: false })),
    customerTags: jest.fn(async () => ({ tags: [] })),
    permissions: jest.fn(async () => ({ me: { role: 'owner' } })),
    loyaltyProgram: jest.fn(async () => ({ enabled: true })),
  };
  const apply = {
    start: jest.fn(),
    client: jest.fn(),
    account: jest.fn(),
    guard: jest.fn(),
    labels: jest.fn(),
    rights: jest.fn(),
    error: jest.fn(),
  };
  const reads = clientReads(
    api as unknown as BusinessApi,
    { orgId: 'org', locationId: 'loc' } as SalonChoice,
  );
  return { api, reads, apply };
}

it('starts optional sections before contacts and visits finish and shares the visible row read', async () => {
  jest.useFakeTimers();
  const { api, reads, apply } = setup();
  let resolve!: (detail: CustomerDetail) => void;
  api.customer.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const row = reads.detail('a');
  const close = loadClientCard(reads, 'a', 'owner', apply);
  await jest.advanceTimersByTimeAsync(0);
  expect(apply.client).not.toHaveBeenCalled();
  for (const section of [apply.account, apply.guard, apply.labels, apply.rights])
    expect(section).toHaveBeenCalledTimes(1);
  resolve({ id: 'a', visits: [] } as unknown as CustomerDetail);
  await row;
  await jest.advanceTimersByTimeAsync(0);
  expect(apply.client).toHaveBeenCalledTimes(1);
  await reads.program('org');
  close();
  const leave = loadClientCard(reads, 'a', 'owner', apply);
  await reads.program('org');
  await jest.advanceTimersByTimeAsync(0);
  expect(apply.client).toHaveBeenCalledTimes(2);
  for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
  leave();
});

it('does not reuse a failed, expired or cancelled request or read manager sections as staff', async () => {
  jest.useFakeTimers();
  const { api, reads, apply } = setup();
  api.customer
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ id: 'a' } as CustomerDetail);
  await expect(reads.detail('a')).rejects.toThrow('offline');
  const cancel = loadClientCard(reads, 'a', 'staff', apply);
  cancel();
  const close = loadClientCard(reads, 'a', 'staff', apply);
  await jest.advanceTimersByTimeAsync(0);
  expect(api.customer).toHaveBeenCalledTimes(3);
  expect(apply.client).toHaveBeenCalledTimes(1);
  expect(api.loyaltyAccount).not.toHaveBeenCalled();
  expect(api.guardClient).not.toHaveBeenCalled();
  expect(api.customerTags).not.toHaveBeenCalled();
  close();
  await jest.advanceTimersByTimeAsync(30001);
  await reads.detail('a');
  expect(api.customer).toHaveBeenCalledTimes(4);
});

it('refreshes details when a newer row is returned by a search', async () => {
  const { api, reads } = setup();
  api.customer
    .mockResolvedValueOnce({ id: 'a', version: 1 } as CustomerDetail)
    .mockResolvedValueOnce({ id: 'a', version: 2 } as CustomerDetail);
  await reads.detail('a', undefined, 1);
  expect((await reads.detail('a', undefined, 2)).version).toBe(2);
  expect(api.customer).toHaveBeenCalledTimes(2);
});
