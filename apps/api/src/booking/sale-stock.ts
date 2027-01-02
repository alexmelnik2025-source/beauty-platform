import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Prisma, StockMovementKind } from '../generated/prisma/client';
import { heldQuantities } from '../shop/put-aside';

/** Task 440: writes down one change of the pieces in stock. */
export async function movement(
  tx: Prisma.TransactionClient,
  productId: string,
  kind: StockMovementKind,
  change: number,
  quantityAfter: number | null,
  userId: string,
  note: string | null = null,
  reservationId?: string,
) {
  const row = await tx.stockMovement.create({
    data: { productId, kind, change, quantityAfter, createdByUserId: userId, note },
    include: { product: { select: { externalRef: true, locationId: true } } },
  });
  // Inbound Base corrections have their own history writer (stockMoved).
  const { externalRef, locationId } = row.product;
  if (!externalRef?.startsWith('base:')) return;
  // Token replacement detaches pending writes. Do not enqueue for the old
  // account while that transaction is committing.
  const [connection] = await tx.$queryRaw<
    { id: string; inventoryId: string | null; warehouseId: string | null }[]
  >`
    SELECT id, inventory_id AS "inventoryId", warehouse_id AS "warehouseId"
    FROM shop_integration WHERE location_id = ${locationId}::uuid AND provider = 'base'
    FOR SHARE`;
  const reservation =
    reservationId &&
    (await tx.productReservation.findUniqueOrThrow({
      where: { id: reservationId, productId, locationId },
      select: { baseOrderId: true },
    }));
  await tx.baseStockOutbox.create({
    data: {
      movementId: row.id,
      productId,
      externalRef,
      integrationId: connection?.id,
      warehouseId:
        connection && externalRef.startsWith(`base:${connection.inventoryId}:`)
          ? connection.warehouseId
          : null,
      reservationId,
      // Handing over an order already charged to this warehouse needs no stock write.
      confirmedAt: reservation && reservation.baseOrderId ? new Date() : null,
    },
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
  reservationId?: string,
): Promise<boolean> {
  if (product.stockQuantity === null) return false;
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
  await movement(
    tx,
    product.id,
    'sale',
    -quantity,
    left.stockQuantity,
    userId,
    null,
    reservationId,
  );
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
