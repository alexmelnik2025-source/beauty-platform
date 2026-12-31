import { expect, it, vi } from 'vitest';
import { changeQuantity, loadBookingProducts, sameBookingContact } from '../src/bookingProducts';
import { productIdsForBooking } from '../src/shopTransfer';

const product = {
  id: 'oil',
  name: 'Oil',
  priceGrosze: 2500,
  available: true,
  stockQuantity: 1,
  brand: null,
  photoId: null,
  category: null,
  catalogProductId: null,
  description: null,
};
const visit = {
  id: 'last',
  status: 'completed',
  start: '2026-12-30T10:00:00Z',
  salon: { slug: 'shop' },
};

function catalog(products: unknown, items: unknown = [], used: unknown = []) {
  return {
    salonProducts: async () => ({ currency: 'PLN', fulfillment: ['pickup_at_salon'], products }),
    appointments: async () => ({ items }),
    usedProducts: vi.fn(async () => ({ products: used })),
  } as unknown as Parameters<typeof loadBookingProducts>[0];
}

it('keeps only usable products and limits repeated additions to stock', async () => {
  const api = catalog([
    product,
    { ...product, id: 'a', priceGrosze: '25' },
    { ...product, id: 'b', available: 'false' },
    { ...product, id: 'c', stockQuantity: '2' },
    { ...product, id: ' ' },
    { ...product, id: 'd', name: null },
  ]);
  expect((await loadBookingProducts(api, 'shop', false))?.other).toEqual([product]);
  expect(changeQuantity(changeQuantity([], product, 1), product, 1)).toEqual(['oil']);
});

it('skips missing rows and visits without an ID', async () => {
  const api = catalog(
    [null, product],
    [null, visit, { ...visit, id: '', start: '2026-12-31' }],
    [null, { ...product, reservedForNext: false }],
  );
  expect((await loadBookingProducts(api, 'shop', true))?.previous).toEqual([product]);
  expect(api.usedProducts).toHaveBeenCalledWith('last');
});

it('does not suggest a product with unknown reservation status', async () => {
  expect(
    await loadBookingProducts(catalog([product], [visit], [product]), 'shop', true),
  ).toBeNull();
});

it('discards history received after leaving booking', async () => {
  const controller = new AbortController();
  const api = catalog([product], [visit]);
  api.usedProducts = async () => {
    controller.abort();
    return {
      products: [],
      currency: 'PLN',
      nextVisit: null,
      rebook: { serviceId: 'cut', staffId: 'anna' },
    };
  };
  expect(await loadBookingProducts(api, 'shop', true, controller.signal)).toBeNull();
});

it('does not match a malformed saved contact', () => {
  expect(
    sameBookingContact(
      { name: null, phone: 123 as unknown as string },
      { name: '', phone: '123' },
      '48',
    ),
  ).toBe(false);
});

it('checks reservations before expanding quantities even when called directly', () => {
  const row = { id: 'one', productId: 'oil', status: 'reserved', quantity: 2 };
  const rows = [{ ...row, id: 'bad', quantity: '3' }, row, row, null] as unknown as Parameters<
    typeof productIdsForBooking
  >[0];
  expect(productIdsForBooking(rows)).toEqual(['oil', 'oil']);
});

it('distinguishes missing lists from an empty catalog so booking can retry', async () => {
  for (const api of [catalog(null), catalog([product], null), catalog([product], [visit], null)]) {
    await expect(loadBookingProducts(api, 'shop', true)).rejects.toThrow(TypeError);
  }
  expect(await loadBookingProducts(catalog([]), 'shop', true)).toBeNull();
});
