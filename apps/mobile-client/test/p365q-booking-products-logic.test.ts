import { expect, it, vi } from 'vitest';
import { loadBookingProducts, refreshSelection, type BookingProduct } from '../src/bookingProducts';

type Api = Parameters<typeof loadBookingProducts>[0];
type Catalog = Awaited<ReturnType<Api['salonProducts']>>;

const oil: BookingProduct = {
  id: 'oil',
  name: 'Oil',
  available: true,
  priceGrosze: 2500,
  brand: null,
  photoId: null,
  category: null,
  catalogProductId: null,
  description: null,
};
const catalog: Catalog = { currency: 'PLN', fulfillment: ['pickup_at_salon'], products: [oil] };

function mockApi(response: Partial<Catalog>) {
  return {
    salonProducts: async () => response as Catalog,
    appointments: vi.fn<Api['appointments']>().mockResolvedValue({ items: [] }),
    usedProducts: vi.fn<Api['usedProducts']>(),
  };
}

it.each([
  { reason: 'empty catalog', products: [] },
  {
    reason: 'unavailable despite positive stock',
    products: [{ ...oil, available: false, stockQuantity: 5 }],
  },
  { reason: 'zero stock', products: [{ ...oil, stockQuantity: 0 }] },
  {
    reason: 'unsafe stock count',
    products: [{ ...oil, stockQuantity: Number.MAX_SAFE_INTEGER + 1 }],
  },
])('skips visit history for $reason', async ({ products }) => {
  const api = mockApi({ ...catalog, products });
  expect(await loadBookingProducts(api, 'salon', true)).toBeNull();
  expect(api.appointments).not.toHaveBeenCalled();
});

it.each(['currency', 'fulfillment'] as const)(
  'rejects a catalog missing %s before reading history',
  async (field) => {
    const response: Partial<Catalog> = { ...catalog };
    delete response[field];
    const api = mockApi(response);
    await expect(loadBookingProducts(api, 'salon', true)).rejects.toThrow(TypeError);
    expect(api.appointments).not.toHaveBeenCalled();
  },
);

it('caps an oversized selection at ten even at the largest safe stock count', () => {
  const items = {
    currency: 'PLN',
    previous: [{ ...oil, stockQuantity: Number.MAX_SAFE_INTEGER }],
    other: [],
  };
  const current = {
    items,
    ids: Array<string>(1000).fill(oil.id),
    personalIds: [oil.id],
    removed: [],
  };
  expect(refreshSelection(current, items)).toEqual({
    items,
    ids: Array<string>(10).fill(oil.id),
    personalIds: [oil.id],
    removed: ['Oil × 990'],
  });
});
