import type { Lot, OfferLotLabel, Prisma } from '../generated/prisma/client';
import { AppException, notFound } from '../common/app-exception';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Record a verified count for one real LOT at an authorized seller location.
 * Use an absolute count so retrying the same verification moves nothing twice.
 * This only partitions physical stock. It never grants permission to sell it.
 */
export function reconcileLot(db: PrismaService, scope: LotScope, lotId: string, quantity: number) {
  return db.$transaction((tx) => reconcileLotInTransaction(tx, scope, lotId, quantity));
}

type LotScope = { sellerId: string; warehouseId: string; productId: string };

export async function reconcileLotInTransaction(
  tx: Prisma.TransactionClient,
  scope: LotScope,
  lotId: string,
  quantity: number,
) {
  if (!Number.isSafeInteger(quantity) || quantity < 0)
    throw new AppException(400, 'VALIDATION_ERROR', 'Invalid LOT count');

  const { sellerId, warehouseId, productId } = scope;
  // Match the lock order of Product writes, which may also relink the offer.
  const [offer] = await tx.$queryRaw<{ variant_id: string }[]>`
      SELECT o.variant_id FROM product p
      JOIN seller_offer o ON o.legacy_product_id = p.id
      JOIN lot l ON l.variant_id = o.variant_id
      WHERE p.id = ${productId}::uuid AND p.location_id = ${warehouseId}::uuid
        AND o.seller_id = ${sellerId}::uuid AND l.id = ${lotId}::uuid
      FOR UPDATE OF p, o`;
  if (!offer) throw notFound('Offer or LOT');

  const key = { productId, warehouseId, lotId };
  const where = { productId_warehouseId_lotId: key };
  const previous = await tx.stockBalance.findUnique({ where });
  const delta = quantity - (previous?.quantity ?? 0);
  const pending = await tx.stockBalance.findFirst({
    where: { productId, warehouseId, lotId: null },
  });
  if (!pending) throw new AppException(409, 'NOT_COUNTED', 'Stock is not counted');
  if (delta > pending.quantity)
    throw new AppException(409, 'OUT_OF_STOCK', 'LOT count exceeds physical stock');
  if (!delta) return;
  await tx.stockBalance.update({
    where: { id: pending.id },
    data: { quantity: { decrement: delta } },
  });
  if (quantity === 0) await tx.stockBalance.delete({ where });
  else await tx.stockBalance.upsert({ where, create: { ...key, quantity }, update: { quantity } });
}

// A09 LOTs may predate local labels. Only the dates are seller-specific:
// a recall must still apply to every offer of this LOT.
type LabelScope = { sellerId: string; lotLabels: OfferLotLabel[] };

export function offerLabels(offer: LabelScope | null) {
  return new Map(
    offer?.lotLabels.filter((l) => l.sellerId === offer.sellerId).map((l) => [l.lotId, l]),
  );
}

export function offerLot(lot: Lot, labels: Map<string, OfferLotLabel>) {
  const label = labels.get(lot.id);
  return label ? { ...lot, expiresOn: label.expiresOn, paoMonths: label.paoMonths } : lot;
}

export async function offerBalances(
  tx: Prisma.TransactionClient,
  productId: string,
  warehouseId: string,
  offer: LabelScope | null,
) {
  const balances = await tx.stockBalance.findMany({
    where: { productId, warehouseId },
    include: { lot: true },
    orderBy: { lotId: 'asc' },
  });
  return sortBalances(balances, offer);
}

/** The first to expire first, by the dates on this offer's labels. Expects them in LOT order. */
export function sortBalances<T extends { lot: Lot | null }>(
  balances: T[],
  offer: LabelScope | null,
) {
  const labels = offerLabels(offer);
  for (const balance of balances) {
    if (balance.lot) balance.lot = offerLot(balance.lot, labels);
  }
  // Stable sort preserves LOT order for equal dates and places PAO-only lots last.
  const expiry = (lot: Lot | null) => lot?.expiresOn?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return balances.sort((a, b) => expiry(a.lot) - expiry(b.lot));
}
