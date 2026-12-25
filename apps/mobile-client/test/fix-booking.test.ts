import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import {
  finishBookingProducts,
  productsToSend,
  reserveBookingProducts,
} from '../src/screens/BookingScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({}));

it('counts confirmed products separately and continues after a lost reservation response', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('Connection interrupted'))
    .mockResolvedValueOnce(Response.json({}));
  const api = new ClientApi('', { get: async () => null, set: async () => {} }, fetch);

  await expect(reserveBookingProducts(api, 'visit', ['oil', 'wax'])).resolves.toEqual({
    confirmed: 1,
    unconfirmed: 1,
  });
  expect(
    fetch.mock.calls.map(([url, init]) => [
      url,
      init?.method,
      JSON.parse(String(init?.body)).productId,
    ]),
  ).toEqual([
    ['/v1/public/appointments/visit/products', 'POST', 'oil'],
    ['/v1/public/appointments/visit/products', 'POST', 'wax'],
  ]);
});

it('reports an unconfirmed product when none could be put aside', async () => {
  const reserveByToken = vi
    .fn<ClientApi['reserveByToken']>()
    .mockRejectedValue(new Error('Sold out'));
  await expect(reserveBookingProducts({ reserveByToken }, 'visit', ['wax'])).resolves.toEqual({
    confirmed: 0,
    unconfirmed: 1,
  });
  expect(reserveByToken).toHaveBeenCalledExactlyOnceWith('visit', 'wax');
});

it('sends the chosen products with the booking, counted per product', () => {
  expect(productsToSend(['paste', 'wax', 'paste'])).toEqual([
    { productId: 'paste', quantity: 2 },
    { productId: 'wax', quantity: 1 },
  ]);
  expect(productsToSend([])).toBeUndefined();
  expect(productsToSend(Array.from({ length: 11 }, () => 'paste'))).toBeUndefined();
  expect(productsToSend(Array.from({ length: 11 }, (_, i) => `product-${i}`))).toBeUndefined();
});

it('asks only for the pieces the booking did not put aside', async () => {
  const reserveByToken = vi.fn<ClientApi['reserveByToken']>().mockRejectedValue(new Error('gone'));
  const reserved = {
    productId: 'paste',
    quantity: 2,
    status: 'reserved' as const,
    reservationId: 'r',
    name: 'Paste',
    unitPriceGrosze: 3995,
  };
  const all = { manageToken: 'visit', products: [reserved] };
  await expect(finishBookingProducts({ reserveByToken }, all, ['paste', 'paste'])).resolves.toEqual(
    { confirmed: 2, unconfirmed: 0 },
  );
  expect(reserveByToken).not.toHaveBeenCalled();

  const some = {
    manageToken: 'visit',
    products: [
      reserved,
      { productId: 'wax', quantity: 1, status: 'out_of_stock' as const, left: 0 },
    ],
  };
  await expect(
    finishBookingProducts({ reserveByToken }, some, ['paste', 'wax', 'paste']),
  ).resolves.toEqual({ confirmed: 2, unconfirmed: 1 });
  expect(reserveByToken).toHaveBeenCalledExactlyOnceWith('visit', 'wax');
});
