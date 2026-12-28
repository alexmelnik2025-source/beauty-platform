import { expect, it, vi } from 'vitest';
import { ClientApi, type ClientAppointment, type VisitProducts } from '../src/api';
import { changeQuantity, loadBookingProducts, remaining } from '../src/bookingProducts';
import { quantityChange, removeReservations } from '../src/visitQuantity';

const product = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 4200,
  available: true,
  category: null,
  catalogProductId: null,
  description: null,
};

it.each([null, 25])('limits each booking product to ten pieces with stock %s', (stockQuantity) => {
  const item = { ...product, stockQuantity };
  const ten = Array<string>(10).fill(item.id);
  expect(changeQuantity(ten, item, 1)).toEqual(ten);
  expect(remaining(item)).toBe(10);
  expect(changeQuantity(ten, item, -1)).toHaveLength(9);
});

it('limits distinct booking products without blocking more pieces or a swap', () => {
  const ten = Array.from({ length: 10 }, (_, i) => String(i));
  expect(changeQuantity(ten, product, 1)).toEqual(ten);
  const first = { ...product, id: '0' };
  expect(changeQuantity(ten, first, 1)).toEqual([...ten, '0']);
  expect(changeQuantity(changeQuantity(ten, first, -1), product, 1)).toEqual([
    ...ten.slice(1),
    'wax',
  ]);
});

const empty: VisitProducts = {
  currency: 'PLN',
  canChange: true,
  available: [product],
  reservations: [],
  totalGrosze: 0,
};
const one: VisitProducts = {
  ...empty,
  totalGrosze: 4200,
  reservations: [
    {
      id: 'r',
      productId: 'wax',
      name: 'Wax',
      quantity: 1,
      unitPriceGrosze: 4200,
      totalGrosze: 4200,
      status: 'reserved',
      photoId: null,
      createdAt: '',
    },
  ],
};

it.each([1, -1] as const)(
  'keeps an unconfirmed quantity change (%i) retryable',
  async (direction) => {
    const [before, after] = direction === 1 ? ([empty, one] as const) : ([one, empty] as const);
    const write = vi.fn(async () => before);
    const api = {
      visitProducts: async () => after,
      reserveProduct: write,
      unreserveProduct: write,
    };
    const change = quantityChange(before, 'wax', direction);
    await expect(change.run(api, 'visit', before)).rejects.toThrow();
    expect(await change.run(api, 'visit', after)).toBe(after);
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it('stops a group removal if the server still lists the reservation as active', async () => {
  const write = vi.fn(async () => one);
  const api = { visitProducts: write, reserveProduct: write, unreserveProduct: write };
  await expect(removeReservations(api, 'visit', one, ['r'], vi.fn())).rejects.toThrow();
});

it('skips an undated visit before comparing valid timestamps across offsets', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'salonProducts').mockResolvedValue({
    currency: 'PLN',
    fulfillment: ['pickup_at_salon'],
    products: [product],
  });
  const visit = (id: string, start: string) =>
    ({ id, start, status: 'completed', salon: { slug: 'salon' } }) as ClientAppointment;
  vi.spyOn(api, 'appointments').mockResolvedValue({
    items: [
      visit('broken', ''),
      visit('earlier', '2026-12-29T00:15:00+02:00'),
      visit('latest', '2026-12-28T23:00:00Z'),
    ],
  });
  const used = vi.spyOn(api, 'usedProducts').mockResolvedValue({
    currency: 'PLN',
    products: [],
    nextVisit: null,
    rebook: { serviceId: 'cut', staffId: 'anna' },
  });
  await loadBookingProducts(api, 'salon', true);
  expect(used).toHaveBeenCalledWith('latest');
});
