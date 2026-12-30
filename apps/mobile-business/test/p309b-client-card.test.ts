import { expect, it, vi } from 'vitest';
import type { BusinessApi, CustomerDetail } from '../src/api';
import { clientReads, loadClientCard } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));

function setup() {
  const customer = vi.fn<BusinessApi['customer']>();
  const api = {
    customer,
    permissions: async () => ({ me: { role: 'owner' } }),
    loyaltyAccount: async () => null,
    guardClient: async () => null,
    customerTags: async () => ({}),
  };
  const reads = clientReads(
    api as unknown as BusinessApi,
    { orgId: 'org', locationId: 'loc' } as SalonChoice,
  );
  const apply = {
    start: vi.fn(),
    client: vi.fn(),
    error: vi.fn(),
    account: vi.fn(),
    guard: vi.fn(),
    labels: vi.fn(),
    rights: vi.fn(),
  };
  return { customer, reads, apply };
}

it.each([{}, { id: 'other' }])(
  'rejects a mismatched card %j and fetches again on immediate retry',
  async (invalid) => {
    const { customer, reads, apply } = setup();
    const valid = { id: 'a' } as CustomerDetail;
    customer.mockResolvedValueOnce(invalid as CustomerDetail).mockResolvedValueOnce(valid);
    let retry!: () => void;
    const close = loadClientCard(reads, 'a', 'staff', {
      ...apply,
      registerRetry: (fn) => {
        retry = fn;
      },
    });
    try {
      await vi.waitFor(() => expect(apply.error).toHaveBeenCalledOnce());
      expect(apply.client).not.toHaveBeenCalled();
      retry();
      await vi.waitFor(() => expect(apply.client).toHaveBeenCalledWith(valid));
      expect(customer).toHaveBeenCalledTimes(2);
    } finally {
      close();
    }
  },
);

it('loads the card without suggestions when the tags response omits the list', async () => {
  const { customer, reads, apply } = setup();
  customer.mockResolvedValue({ id: 'a' } as CustomerDetail);
  const close = loadClientCard(reads, 'a', 'owner', apply);
  try {
    await vi.waitFor(() => expect(apply.labels).toHaveBeenCalledWith([]));
    expect(apply.client).toHaveBeenCalledOnce();
    expect(apply.error).not.toHaveBeenCalled();
  } finally {
    close();
  }
});
