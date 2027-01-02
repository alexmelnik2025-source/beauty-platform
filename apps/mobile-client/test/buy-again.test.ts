import { expect, it, vi } from 'vitest';
import { ApiError, type ClientApi, type ShippingOrder } from '../src/api';
import { buyAgain, canBuyAgain } from '../src/buyAgain';
import { usedLastTime } from '../src/bookingProducts';

const product = (id: string, priceGrosze: number, more = {}) => ({
  id,
  name: id,
  brand: null,
  priceGrosze,
  available: true,
  catalogProductId: null,
  category: null,
  description: null,
  photoId: null,
  ...more,
});
const order = (items: [string | null, string, number][], more = {}) =>
  ({
    status: 'delivered',
    paymentMethod: 'at_salon',
    salonName: 'Iris',
    salonSlug: 'iris',
    salonAddress: 'Prosta 1',
    items: items.map(([productId, name, quantity]) => ({
      productId,
      name,
      quantity,
      unitPriceGrosze: 100,
    })),
    ...more,
  }) as unknown as ShippingOrder & { salonSlug: string };
const shop = (products: object[], fulfillment = ['pickup_at_salon', 'shipping']) => {
  const salonProducts = vi.fn(async () => ({ currency: 'PLN', fulfillment, products }));
  return { salonProducts } as unknown as ClientApi;
};

it('takes what is still sold at today’s price and names what is gone', async () => {
  const api = shop([
    product('wax', 4990, { marketOfferId: 'offer-wax' }),
    product('gel', 2000, { available: false }),
  ]);
  const again = await buyAgain(
    api,
    order([
      ['wax', 'Old wax', 2],
      ['gel', 'Gel', 1],
      ['oil', 'Oil', 1],
      [null, 'Deleted', 1],
    ]),
    'PL',
  );
  expect(api.salonProducts).toHaveBeenCalledWith('iris', undefined, 'PL');
  expect(again.gone).toEqual(['Gel', 'Oil', 'Deleted']);
  expect(again.rows).toHaveLength(1);
  expect(again.rows[0]).toMatchObject({ quantity: 2, marketOfferId: 'offer-wax' });
  expect(again.rows[0]!.row.offers[0]).toMatchObject({
    priceGrosze: 4990,
    salon: { slug: 'iris', addressLine: 'Prosta 1' },
  });
  expect(again.courier).toBeUndefined();
});

it('keeps an order by courier with the salon’s own delivery', async () => {
  const products = [product('wax', 4990, { marketOfferId: 'offer-wax' })];
  const sent = order([['wax', 'Wax', 1]], { paymentMethod: 'cod' });
  const again = await buyAgain(shop(products), sent);
  expect(again.courier).toBe('iris');
  expect(again.rows[0]!.marketOfferId).toBeUndefined();
  // The salon no longer sends: the same product is collected.
  const here = await buyAgain(shop(products, ['pickup_at_salon']), sent);
  expect(here.courier).toBeUndefined();
  expect(here.rows[0]!.marketOfferId).toBe('offer-wax');
});

it('a closed shop sells nothing; another failure is not taken for that', async () => {
  const failing = (status: number) =>
    ({ salonProducts: async () => Promise.reject(new ApiError(status, 'x')) }) as never;
  const one = order([['wax', 'Wax', 1]]);
  expect(await buyAgain(failing(404), one)).toEqual({ rows: [], gone: ['Wax'] });
  await expect(buyAgain(failing(500), one)).rejects.toThrow();
});

it('only a finished order of a known salon can be repeated', () => {
  expect(canBuyAgain(order([['wax', 'Wax', 1]]))).toBe(true);
  expect(canBuyAgain(order([['wax', 'Wax', 1]], { status: 'cancelled' }))).toBe(false);
  expect(canBuyAgain(order([['wax', 'Wax', 1]], { salonSlug: undefined }))).toBe(false);
});

it('suggests what was used at the last visit to this very salon', async () => {
  const visit = (id: string, slug: string, start: string, status = 'completed') => ({
    id,
    start,
    status,
    salon: { slug },
  });
  const usedProducts = vi.fn(async () => ({
    products: [
      { id: 'powder', available: true, reservedForNext: false },
      { id: 'wax', available: true, reservedForNext: true },
      { id: 'gel', available: false, reservedForNext: false },
    ],
  }));
  const api = {
    appointments: async () => ({
      items: [
        visit('old', 'iris', '2026-10-01T10:00:00Z'),
        visit('last', 'iris', '2026-12-01T10:00:00Z'),
        visit('missed', 'iris', '2026-12-20T10:00:00Z', 'no_show'),
        visit('other', 'lotos', '2026-12-24T10:00:00Z'),
      ],
    }),
    usedProducts,
  } as unknown as ClientApi;
  expect((await usedLastTime(api, 'iris')).map((p) => p.id)).toEqual(['powder']);
  expect(usedProducts).toHaveBeenCalledWith('last');
  expect(await usedLastTime(api, 'rosa')).toEqual([]);
});
