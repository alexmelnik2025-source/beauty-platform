import { AppException } from '../common/app-exception';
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

/** Read visit, pickup and delivery holds in one snapshot, including at the till. */
export async function heldQuantities(tx: Prisma.TransactionClient, productIds: string[]) {
  const result = new Map<string, number>();
  if (!productIds.length) return result;
  const rows = await tx.$queryRaw<{ product_id: string; held: bigint }[]>`
    SELECT product_id, sum(quantity) AS held FROM stock_hold
    WHERE product_id = ANY(${productIds}::uuid[])
    GROUP BY product_id`;
  for (const row of rows) result.set(row.product_id, Number(row.held));
  return result;
}

/**
 * Call after putting pieces of these locked products aside. A hold is a row of its own, so the till,
 * whose serializable snapshot is older than its wait for the product's lock, would not see it and
 * would sell the same piece. A write to the product makes PostgreSQL send that sale to start again.
 */
export async function markHeld(tx: Prisma.TransactionClient, productIds: string[]) {
  await tx.$executeRaw`UPDATE product SET location_id = location_id
    WHERE id = ANY(${productIds}::uuid[])`;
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
  options: { afterVisitPickup?: boolean; recommendedById?: string } = {},
): Promise<{ reservation: ProductReservation } | { left: number } | null> {
  const afterVisitPickup = options.afterVisitPickup ?? false;
  await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid AND location_id = ${visit.locationId}::uuid FOR UPDATE`;
  const fresh = await tx.product.findFirst({
    where: {
      id: productId,
      locationId: visit.locationId,
      location: { shopPaused: false },
      active: true,
      inSalonShop: true,
    },
    select: { stockQuantity: true, priceGrosze: true, name: true, country: true, currency: true },
  });
  if (!fresh || !matchesMarket(fresh, market)) return null;
  if (fresh.stockQuantity !== null) {
    const held = await heldQuantities(tx, [productId]);
    const left = fresh.stockQuantity - (held.get(productId.toLowerCase()) ?? 0);
    if (left < quantity) return { left: Math.max(0, left) };
  }
  // A deferred recommendation can also be consumed by choosing the same item while booking.
  // Read its source before the pending choices are cleared below.
  let recommendedById = options.recommendedById;
  if (!recommendedById && !afterVisitPickup && visit.customerId) {
    const chosen = await tx.nextVisitProduct.findFirst({
      where: {
        productId,
        appointment: { locationId: visit.locationId, customerId: visit.customerId },
      },
      select: { appointment: { select: { staffId: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    recommendedById = chosen?.appointment.staffId;
  }
  // Explicit and deferred recommendations take precedence over a cancelled visit.
  const moving: Prisma.ProductReservationWhereInput | null =
    !afterVisitPickup && visit.customerId
      ? {
          locationId: visit.locationId,
          productId,
          status: 'reserved',
          appointment: {
            id: { not: visit.id },
            locationId: visit.locationId,
            customerId: visit.customerId,
            status: 'cancelled',
          },
        }
      : null;
  if (moving && !recommendedById) {
    const source = await tx.productReservation.findFirst({
      where: { ...moving, recommendedById: { not: null } },
      select: { recommendedById: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    recommendedById = source?.recommendedById ?? undefined;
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
      recommendedById,
    },
  });
  await markHeld(tx, [productId]);
  // An order to pick up after the visit is not a reservation for a visit: nothing moves.
  if (moving && visit.customerId) {
    // "Przenieść produkty na nowy termin?": the same product waiting on a cancelled visit of this
    // client is now moved here — the old reservation is settled, so neither the client's old
    // visit page nor the salon's card of the cancelled visit offers it again (task 605).
    await tx.productReservation.updateMany({
      where: moving,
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
 * Locks the given products and those the client chose for the next visit, all by id: the one
 * order every other writer of several products uses, so a booking cannot deadlock with an order.
 */
async function lockForVisit(tx: Prisma.TransactionClient, visit: Visit, productIds: string[] = []) {
  const chosen = visit.customerId
    ? await tx.nextVisitProduct.findMany({
        where: { appointment: { locationId: visit.locationId, customerId: visit.customerId } },
        select: { productId: true },
      })
    : [];
  const ids = [...productIds, ...chosen.map((c) => c.productId)];
  if (ids.length)
    await tx.$queryRaw`SELECT id FROM product
      WHERE id = ANY(${ids}::uuid[]) AND location_id = ${visit.locationId}::uuid
      ORDER BY id FOR UPDATE`;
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
  await lockForVisit(tx, visit);
  const chosen = await tx.nextVisitProduct.findMany({
    where: {
      appointment: { locationId: visit.locationId, customerId: visit.customerId },
      product: {
        locationId: visit.locationId,
        location: { shopPaused: false },
        active: true,
        inSalonShop: true,
      },
    },
    select: { productId: true, appointment: { select: { staffId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!chosen.length) return 0;
  const market = await purchaseMarket(tx, visit.locationId);
  if (!market) return 0;
  let moved = 0;
  const seen = new Set<string>();
  for (const { productId, appointment } of chosen) {
    if (seen.has(productId)) continue;
    seen.add(productId);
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
    const result = await putAside(tx, visit, productId, 1, market, {
      recommendedById: appointment.staffId,
    });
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
 * left. A product that cannot be put aside never fails the booking: its result says why.
 * Results come back in the order of the request.
 */
export async function putAsideChosen(
  tx: Prisma.TransactionClient,
  visit: Visit,
  items: readonly { productId: string; quantity: number }[],
): Promise<ChosenProductResult[]> {
  // PostgreSQL returns lowercase UUIDs, including the keys used by heldQuantities.
  const productIds = items.map((item) => item.productId.toLowerCase());
  if (new Set(productIds).size !== items.length) {
    throw new AppException(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { path: 'products', message: 'Each product only once' },
    ]);
  }
  const market = await purchaseMarket(tx, visit.locationId);
  if (!market) {
    return items.map(({ productId, quantity }) => ({
      productId,
      quantity,
      status: 'not_available',
    }));
  }
  await lockForVisit(tx, visit, productIds);
  const results: ChosenProductResult[] = [];
  for (const { productId, quantity } of items) {
    const outcome = await putAside(tx, visit, productId, quantity, market);
    if (!outcome) {
      results.push({ productId, quantity, status: 'not_available' });
      continue;
    }
    results.push(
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
  return results;
}
