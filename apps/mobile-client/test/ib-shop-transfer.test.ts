import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { canMove, productIdsForBooking } from '../src/shopTransfer';
import { reserveBookingProducts } from '../src/screens/BookingScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({}));

type Reservation = VisitProducts['reservations'][number];

function reservation(
  id: string,
  productId: string | null,
  quantity: number,
  status: Reservation['status'] = 'reserved',
): Reservation {
  return {
    id,
    productId,
    name: id,
    quantity,
    status,
    unitPriceGrosze: 1299,
    totalGrosze: quantity * 1299,
    photoId: null,
    createdAt: '2026-12-01T10:00:00Z',
  };
}

it('leaves collected, expired, cancelled, deleted and empty rows on the old visit', () => {
  const rows = [
    reservation('collected', 'wax', 2, 'handed'),
    reservation('expired', 'wax', 3, 'expired'),
    reservation('returned', 'oil', 1, 'cancelled'),
    reservation('deleted', null, 2),
    reservation('empty', 'oil', 0),
  ];
  expect(productIdsForBooking(rows.filter(canMove))).toEqual([]);
});

it('carries every reserved piece forward and counts only confirmed pickups if stock runs short', async () => {
  const rows = [
    reservation('first', 'oil', 2),
    reservation('second', 'oil', 1),
    reservation('third', 'wax', 2),
  ];
  const pieces = productIdsForBooking(rows.filter(canMove));
  expect(pieces).toEqual(['oil', 'oil', 'oil', 'wax', 'wax']);

  const stock: Record<string, number> = { oil: 1, wax: 2 };
  const writes: unknown[] = [];
  const api = new ClientApi(
    '',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      const body = JSON.parse(String(init?.body));
      writes.push([url, init?.method, body]);
      if (stock[body.productId]! < body.quantity) {
        return Response.json({ error: { code: 'OUT_OF_STOCK' } }, { status: 409 });
      }
      stock[body.productId]! -= body.quantity;
      return Response.json({});
    },
  );

  await expect(reserveBookingProducts(api, 'new-visit', pieces)).resolves.toEqual({
    confirmed: 3,
    unconfirmed: 2,
  });
  expect(writes).toEqual(
    pieces.map((productId) => [
      '/v1/public/appointments/new-visit/products',
      'POST',
      { productId, quantity: 1 },
    ]),
  );
});
