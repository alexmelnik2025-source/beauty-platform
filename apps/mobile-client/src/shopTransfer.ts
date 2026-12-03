import type { VisitProducts } from './api';

type Reservation = VisitProducts['reservations'][number];
type Transferable = Reservation & { productId: string };

export function canMove(reservation: Reservation): reservation is Transferable {
  return (
    reservation.status === 'reserved' && reservation.productId !== null && reservation.quantity > 0
  );
}

/** Booking requests one piece per ID, including separate reservations of the same product. */
export function productIdsForBooking(reservations: Transferable[]): string[] {
  return reservations.flatMap(({ productId, quantity }) => Array<string>(quantity).fill(productId));
}
