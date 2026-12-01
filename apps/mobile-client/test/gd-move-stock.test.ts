import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { reserveBookingProducts } from '../src/screens/BookingScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({}));

it('confirms only the pieces still in stock when moving several of the same product', async () => {
  const requests: unknown[] = [];
  const api = new ClientApi(
    '',
    { get: async () => null, set: async () => {} },
    async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return requests.length <= 1
        ? Response.json({})
        : Response.json({ error: { code: 'OUT_OF_STOCK' } }, { status: 409 });
    },
  );
  await expect(reserveBookingProducts(api, 'new-visit', ['oil', 'oil', 'oil'])).resolves.toEqual({
    confirmed: 1,
    unconfirmed: 2,
  });
  expect(requests).toEqual(Array(3).fill({ productId: 'oil', quantity: 1 }));
});
