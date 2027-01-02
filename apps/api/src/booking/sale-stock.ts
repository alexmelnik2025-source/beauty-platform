import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Prisma, StockMovementKind } from '../generated/prisma/client';
import { heldQuantities } from '../shop/put-aside';

/** One physical count, less the holds for visits, pickups and deliveries. */
export function freeStock(quantity: number | null, held = 0) {
  return quantity === null ? null : Math.max(0, quantity - held);
}

export function lowStock(quantity: number | null, held: number, threshold: number | null) {
  const free = freeStock(quantity, held);
  return free !== null && threshold !== null && free <= threshold;
}

/** Task 440: writes down one change of the pieces in stock. */
export function movement(
  tx: Prisma.TransactionClient,
  productId: string,
  kind: StockMovementKind,
  change: number,
  quantityAfter: number | null,
  userId: string,
  note: string | null = null,
) {
  return tx.stockMovement.create({
    data: { productId, kind, change, quantityAfter, createdByUserId: userId, note },
  });
}

/**
 * Takes sold pieces from the stock of a product the caller has locked. Pieces put aside for
 * clients are not for sale. False when the product does not count its pieces.
 */
export async function takeStock(
  tx: Prisma.TransactionClient,
  product: { id: string; stockQuantity: number | null },
  quantity: number,
  userId: string,
): Promise<boolean> {
  if (product.stockQuantity === null) return false;
  // Salon sales do not identify a LOT and reset its breakdown. When any
  // stocked LOT is expired we cannot guarantee which piece would be sold.
  // The product lock serializes counts and local label corrections. Lock
  // global dates too, in the same order as Market, before checking expiry.
  const lots = await tx.$queryRaw<{ expired: boolean | null }[]>`
    SELECT (CASE WHEN label.lot_id IS NULL THEN l.expires_on ELSE label.expires_on END)
      < (clock_timestamp() AT TIME ZONE loc.timezone)::date AS expired
    FROM stock_balance b
    JOIN lot l ON l.id = b.lot_id
    JOIN location loc ON loc.id = b.warehouse_id
    LEFT JOIN seller_offer o ON o.legacy_product_id = b.product_id
    LEFT JOIN offer_lot_label label ON label.product_id = b.product_id
      AND label.seller_id = o.seller_id AND label.lot_id = l.id
    WHERE b.product_id = ${product.id}::uuid AND b.quantity > 0
    ORDER BY l.id FOR SHARE OF l`;
  if (lots.some((lot) => lot.expired))
    throw new AppException(
      HttpStatus.CONFLICT,
      'LOT_EXPIRED',
      'Remove expired stock before selling',
    );
  const held = await heldQuantities(tx, [product.id]);
  if (product.stockQuantity - (held.get(product.id) ?? 0) < quantity)
    throw new AppException(HttpStatus.CONFLICT, 'OUT_OF_STOCK', 'Not enough available pieces');
  // Only if there are enough pieces at this moment.
  const taken = await tx.product.updateMany({
    where: { id: product.id, stockQuantity: { gte: quantity } },
    data: { stockQuantity: { decrement: quantity } },
  });
  if (taken.count !== 1) {
    throw new AppException(
      HttpStatus.CONFLICT,
      'OUT_OF_STOCK',
      `Only ${product.stockQuantity} in stock`,
    );
  }
  const left = await tx.product.findUniqueOrThrow({ where: { id: product.id } });
  await movement(tx, product.id, 'sale', -quantity, left.stockQuantity, userId);
  return true;
}

/**
 * The pieces go back to stock if the sale took them (task 622: not when the product started
 * counting only after the sale) and the product still counts them.
 */
export async function returnStock(
  tx: Prisma.TransactionClient,
  sale: { productId: string | null; stockTaken: boolean; quantity: number },
  userId: string,
): Promise<void> {
  if (!sale.productId || !sale.stockTaken) return;
  const back = await tx.product.updateMany({
    where: { id: sale.productId, stockQuantity: { not: null } },
    data: { stockQuantity: { increment: sale.quantity } },
  });
  if (back.count !== 1) return;
  const after = await tx.product.findUniqueOrThrow({ where: { id: sale.productId } });
  await movement(tx, sale.productId, 'sale_removed', sale.quantity, after.stockQuantity, userId);
}
