import type { CountrySettings, Prisma, ProductReservation } from '../generated/prisma/client';
import { matchesMarket, purchaseMarket } from './country-settings';

/** A visit that still counts: its reservations hold pieces for the client. */
export const LIVE_VISIT: Prisma.AppointmentWhereInput = {
  status: { in: ['confirmed', 'completed'] },
};

/** Reservations that still hold pieces: waiting, on a visit that still counts. */
export const holdingWhere = (productId: string): Prisma.ProductReservationWhereInput => ({
  productId,
  status: 'reserved',
  appointment: LIVE_VISIT,
});

/** Both kinds of hold are counted while their goods are waiting to be handed over. */
export async function heldQuantities(tx: Prisma.TransactionClient, productIds: string[]) {
  const result = new Map<string, number>();
  if (!productIds.length) return result;
  const [visits, orders] = await Promise.all([
    tx.productReservation.groupBy({
      by: ['productId'],
      where: { productId: { in: productIds }, status: 'reserved', appointment: LIVE_VISIT },
      _sum: { quantity: true },
    }),
    tx.shopOrderItem.groupBy({
      by: ['productId'],
      where: {
        productId: { in: productIds },
        order: { status: { in: ['new', 'accepted', 'shipped'] } },
      },
      _sum: { quantity: true },
    }),
  ]);
  for (const row of [...visits, ...orders]) {
    if (row.productId)
      result.set(row.productId, (result.get(row.productId) ?? 0) + (row._sum.quantity ?? 0));
  }
  return result;
}

interface Visit {
  id: string;
  locationId: string;
  customerId: string | null;
}

/**
 * Puts `quantity` pieces of a product aside for a visit, inside the caller's transaction. Locks
 * the product row so two clients cannot both take the last piece, and reads the stock and the
 * price again under the lock. Returns null for a withdrawn or incompatible offer, or the
 * number of pieces left when stock is insufficient. The caller checked the visit may change.
 */
export async function putAside(
  tx: Prisma.TransactionClient,
  visit: Visit,
  productId: string,
  quantity: number,
  market: CountrySettings,
  options: { afterVisitPickup?: boolean } = {},
): Promise<{ reservation: ProductReservation } | { left: number } | null> {
  const afterVisitPickup = options.afterVisitPickup ?? false;
  await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid AND location_id = ${visit.locationId}::uuid FOR UPDATE`;
  const fresh = await tx.product.findFirst({
    where: { id: productId, locationId: visit.locationId, active: true, inSalonShop: true },
    select: { stockQuantity: true, priceGrosze: true, name: true, country: true, currency: true },
  });
  if (!fresh || !matchesMarket(fresh, market)) return null;
  if (fresh.stockQuantity !== null) {
    const held = await heldQuantities(tx, [productId]);
    const left = fresh.stockQuantity - (held.get(productId) ?? 0);
    if (left < quantity) return { left: Math.max(0, left) };
  }
  const reservation = await tx.productReservation.create({
    data: {
      locationId: visit.locationId,
      appointmentId: visit.id,
      productId,
      name: fresh.name,
      quantity,
      unitPriceGrosze: fresh.priceGrosze,
      afterVisitPickup,
    },
  });
  // An order to pick up after the visit is not a reservation for a visit: nothing moves.
  if (!afterVisitPickup && visit.customerId) {
    // "Przenieść produkty na nowy termin?": the same product waiting on a cancelled visit of this
    // client is now moved here — the old reservation is settled, so neither the client's old
    // visit page nor the salon's card of the cancelled visit offers it again (task 605).
    await tx.productReservation.updateMany({
      where: {
        productId,
        status: 'reserved',
        appointment: {
          id: { not: visit.id },
          locationId: visit.locationId,
          customerId: visit.customerId,
          status: 'cancelled',
        },
      },
      data: { status: 'cancelled' },
    });
    // Audit EJ fix: "Odłóż na następną wizytę" chosen before this visit was booked is done now.
    await tx.nextVisitProduct.deleteMany({
      where: {
        productId,
        appointment: { locationId: visit.locationId, customerId: visit.customerId },
      },
    });
  }
  return { reservation };
}

/**
 * Audit EJ fix (28.11.2026): a visit was just booked — what the client chose "Odłóż na następną
 * wizytę" for on an earlier visit in this salon, while they had no next one, is put aside for this
 * visit now (once each). A product sold out meanwhile, hidden from clients or no longer sold keeps
 * waiting (the earlier visit's page shows it unavailable). Never fails the booking.
 */
export async function moveChosenToVisit(
  tx: Prisma.TransactionClient,
  visit: Visit & { status: string; startAt: Date },
): Promise<number> {
  if (!visit.customerId || visit.status !== 'confirmed' || visit.startAt.getTime() <= Date.now()) {
    return 0;
  }
  const chosen = await tx.nextVisitProduct.findMany({
    where: {
      appointment: { locationId: visit.locationId, customerId: visit.customerId },
      product: { locationId: visit.locationId, active: true, inSalonShop: true },
    },
    select: { productId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!chosen.length) return 0;
  const market = await purchaseMarket(tx, visit.locationId);
  if (!market) return 0;
  let moved = 0;
  for (const productId of new Set(chosen.map((c) => c.productId))) {
    const waiting = await tx.productReservation.count({
      where: { appointmentId: visit.id, productId, status: 'reserved' },
    });
    if (waiting > 0) {
      await tx.nextVisitProduct.deleteMany({
        where: {
          productId,
          appointment: { locationId: visit.locationId, customerId: visit.customerId },
        },
      });
      continue;
    }
    const result = await putAside(tx, visit, productId, 1, market);
    if (result && 'reservation' in result) moved += 1;
  }
  return moved;
}

/** What happened to one product the client chose while booking ("Dodaj produkt do wizyty"). */
export type ChosenProductResult =
  | {
      productId: string;
      quantity: number;
      status: 'reserved';
      reservationId: string;
      name: string;
      unitPriceGrosze: number;
    }
  | { productId: string; quantity: number; status: 'out_of_stock'; left: number }
  | { productId: string; quantity: number; status: 'not_available' };

/**
 * "Dodaj produkt do wizyty" (owner 06.12.2026): the products the client chose while booking are
 * put aside for the visit just booked, inside the booking's transaction, with the same rules as
 * "Odbiorę przy wizycie" — a product of this salon, sold and shown to clients, and enough pieces
 * left. A product that cannot be put aside never fails the booking: its result says why. The rows
 * are locked in one order (by id), so two bookings choosing the same products cannot deadlock.
 * Results come back in the order of the request.
 */
export async function putAsideChosen(
  tx: Prisma.TransactionClient,
  visit: Visit,
  items: readonly { productId: string; quantity: number }[],
): Promise<ChosenProductResult[]> {
  const market = await purchaseMarket(tx, visit.locationId);
  if (!market) {
    return items.map(({ productId, quantity }) => ({
      productId,
      quantity,
      status: 'not_available',
    }));
  }
  const results = new Map<string, ChosenProductResult>();
  const ordered = [...items].sort((a, b) => a.productId.localeCompare(b.productId));
  for (const { productId, quantity } of ordered) {
    const outcome = await putAside(tx, visit, productId, quantity, market);
    if (!outcome) {
      results.set(productId, { productId, quantity, status: 'not_available' });
      continue;
    }
    results.set(
      productId,
      'reservation' in outcome
        ? {
            productId,
            quantity,
            status: 'reserved',
            reservationId: outcome.reservation.id,
            name: outcome.reservation.name,
            unitPriceGrosze: outcome.reservation.unitPriceGrosze,
          }
        : { productId, quantity, status: 'out_of_stock', left: outcome.left },
    );
  }
  return items.map((item) => results.get(item.productId)!);
}
