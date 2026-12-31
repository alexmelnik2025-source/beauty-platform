import type { VisitProducts } from './api';

type Reservation = VisitProducts['reservations'][number];
type Transferable = Reservation & { productId: string };

export function canMove(reservation: Reservation): reservation is Transferable {
  return (
    reservation?.status === 'reserved' &&
    typeof reservation.id === 'string' &&
    reservation.id.trim().length > 0 &&
    typeof reservation.productId === 'string' &&
    reservation.productId.trim().length > 0 &&
    // Both booking and standalone reservations accept 1–10 pieces per row.
    Number.isInteger(reservation.quantity) &&
    reservation.quantity >= 1 &&
    reservation.quantity <= 10
  );
}

/** A repeated reservation ID is one row, while different IDs may reserve the same product. */
export function moveRows(reservations: Reservation[]): Transferable[] {
  if (!Array.isArray(reservations)) return [];
  const seen = new Set<string>();
  return reservations.filter((row): row is Transferable => {
    if (!canMove(row) || seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/** Booking requests one piece per ID, including separate reservations of the same product. */
export function productIdsForBooking(reservations: Reservation[]): string[] {
  return moveRows(reservations).flatMap(({ productId, quantity }) =>
    Array<string>(quantity).fill(productId),
  );
}
