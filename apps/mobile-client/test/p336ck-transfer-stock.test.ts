import { expect, it, vi } from 'vitest';
import type { ClientApi, VisitProducts } from '../src/api';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';
import { finishBookingProducts, productsToSend } from '../src/screens/BookingScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({}));

it('counts only confirmed pieces when two reservations exceed the remaining stock', async () => {
  const row: VisitProducts['reservations'][number] = {
    id: 'first',
    productId: 'oil',
    name: 'Oil',
    quantity: 2,
    status: 'reserved',
    unitPriceGrosze: 100,
    totalGrosze: 200,
    photoId: null,
    createdAt: '2026-12-01T10:00:00Z',
  };
  const ids = productIdsForBooking(
    moveRows([row, { ...row }, { ...row, id: 'second', quantity: 1, totalGrosze: 100 }]),
  );
  expect(productsToSend(ids)).toEqual([{ productId: 'oil', quantity: 3 }]);
  const reserveByToken = vi
    .fn<ClientApi['reserveByToken']>()
    .mockRejectedValue(new Error('OUT_OF_STOCK'));
  reserveByToken.mockResolvedValueOnce({
    currency: 'PLN',
    canChange: true,
    reservations: [{ ...row, id: 'new-reservation', quantity: 1, totalGrosze: 100 }],
    available: [],
    totalGrosze: 100,
  });
  const result = await finishBookingProducts(
    { reserveByToken },
    {
      manageToken: 'new',
      products: [{ productId: 'oil', quantity: 3, status: 'out_of_stock', left: 1 }],
    },
    ids,
  );
  expect(result).toEqual({ confirmed: 1, unconfirmed: 2 });
  expect(reserveByToken.mock.calls).toEqual(Array(3).fill(['new', 'oil']));
});
