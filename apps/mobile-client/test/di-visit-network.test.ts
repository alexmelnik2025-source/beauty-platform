import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type UsedProducts, type VisitProducts } from '../src/api';
import { reserveOne, usedProductOrder } from '../src/screens/VisitProductsCard';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

afterEach(() => {
  vi.useRealTimers();
});

function client() {
  return new ClientApi('', { get: async () => null, set: async () => {} });
}

const product = {
  id: 'oil',
  name: 'Oil',
  brand: null,
  photoId: null,
  priceGrosze: 100,
  available: true,
  reservedForNext: false,
};
const list: UsedProducts = {
  currency: 'PLN',
  nextVisit: null,
  rebook: { serviceId: 'cut', staffId: 'a' },
  products: [product],
};

it.each(['orderPickup', 'reserveForNext'] as const)(
  'checks the server before retrying %s',
  async (method) => {
    vi.useFakeTimers();
    const api = client();
    const order = usedProductOrder(api, 'visit');
    const post = vi.spyOn(api, method).mockReturnValueOnce(new Promise(() => {}));
    const timeout = expect(order('oil', method)).rejects.toThrow(TypeError);
    await vi.advanceTimersByTimeAsync(30000);
    await timeout;
    const saved = {
      ...list,
      products: [{ ...product, pickupStatus: 'handed' as const, reservedForNext: true }],
    };
    vi.spyOn(api, 'usedProducts')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(saved);
    await expect(order('oil', method)).rejects.toThrow('offline');
    await expect(order('oil', method)).resolves.toEqual(saved);
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it('allows a retry when only the other action succeeded', async () => {
  const api = client();
  const order = usedProductOrder(api, 'visit');
  const post = vi
    .spyOn(api, 'orderPickup')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue(list);
  vi.spyOn(api, 'usedProducts').mockResolvedValue({
    ...list,
    products: [{ ...product, reservedForNext: true }],
  });
  await expect(order('oil', 'orderPickup')).rejects.toThrow();
  await order('oil', 'orderPickup');
  expect(post).toHaveBeenCalledTimes(2);
});

it('does not repeat a timed-out reservation when a new row already exists', async () => {
  vi.useFakeTimers();
  const api = client();
  const before: VisitProducts = {
    currency: 'PLN',
    canChange: true,
    reservations: [],
    available: [],
    totalGrosze: 0,
  };
  const reserve = reserveOne(api, 'visit', 'oil', before);
  const post = vi.spyOn(api, 'reserveProduct').mockReturnValue(new Promise(() => {}));
  const timeout = expect(reserve(false)).rejects.toThrow(TypeError);
  await vi.advanceTimersByTimeAsync(30000);
  await timeout;
  const after = {
    ...before,
    reservations: [
      {
        id: 'one',
        productId: 'oil',
        name: 'Oil',
        status: 'reserved' as const,
        photoId: null,
        quantity: 1,
        unitPriceGrosze: 100,
        totalGrosze: 100,
        createdAt: '2026-12-01T10:00:00Z',
      },
    ],
  };
  vi.spyOn(api, 'visitProducts').mockResolvedValue(after);
  await expect(reserve(true)).resolves.toEqual(after);
  expect(post).toHaveBeenCalledTimes(1);
});
