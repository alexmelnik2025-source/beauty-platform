import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '../../generated/prisma/client';
import { SENDING } from './base-orders.service';

// Read the same inputs before contacting Base and under the product lock afterwards.
// In particular an order or an acknowledgement may change without changing stockQuantity.
export const stockInputs = {
  stockQuantity: true,
  reservations: {
    where: {
      OR: [
        { baseOrderState: SENDING },
        // A handed piece taken back waits here again, and its order in Base still holds it.
        {
          status: 'reserved',
          baseOrderId: { not: null },
          baseOrderState: { in: ['reserved', 'handed'] },
        },
      ],
    },
    select: { id: true, baseOrderState: true, quantity: true },
    orderBy: { id: 'asc' },
  },
  baseStockOutbox: {
    where: { confirmedAt: null },
    include: {
      movement: { select: { change: true, quantityAfter: true } },
      reservation: { select: { baseOrderId: true } },
    },
    orderBy: { movementId: 'asc' },
  },
} satisfies Prisma.ProductSelect;

export type StockInputs = Prisma.ProductGetPayload<{ select: typeof stockInputs }>;
type Destination = { id: string; warehouseId: string };
type Delivery = { movementIds: string[]; target: number };
type Plan = { stock: number | null; delivery?: Delivery; covered?: string[] };

const bounded = (n: number) => Math.max(0, Math.min(100_000, n));

/** Base counts available units, the salon counts physical units including open orders.
 * Only local movements not already applied by an order or an earlier write adjust Base.
 */
export function stockPlan(
  before: StockInputs | undefined,
  current: StockInputs & { externalRef: string | null },
  connection: Destination,
  remote: number | null,
  writesEnabled: boolean,
): Plan {
  const { stockQuantity, reservations, baseStockOutbox } = current;
  const keep = { stock: stockQuantity };
  if (
    !before ||
    before.stockQuantity !== stockQuantity ||
    !isDeepStrictEqual(before.reservations, reservations) ||
    !isDeepStrictEqual(before.baseStockOutbox, baseStockOutbox) ||
    reservations.some((r) => r.baseOrderState === SENDING)
  )
    return keep;
  if (
    baseStockOutbox.some(
      (row) =>
        row.integrationId !== connection.id ||
        row.warehouseId !== connection.warehouseId ||
        row.externalRef !== current.externalRef ||
        row.movement.quantityAfter === null,
    )
  )
    return keep;
  if (remote === null) return baseStockOutbox.length ? keep : { stock: null };

  const held = reservations.reduce((sum, r) => sum + r.quantity, 0);
  // While nothing is sent to Base, people correct it there by hand. Once both counts agree,
  // the movements so far are in Base too and must not be applied to its later counts.
  const moved = baseStockOutbox.reduce((sum, row) => sum + row.movement.change, 0);
  if (!writesEnabled && moved && remote + held === stockQuantity)
    return { ...keep, covered: baseStockOutbox.map((row) => row.movementId) };
  const covered: string[] = [];
  const pending = baseStockOutbox.filter((row) => {
    // A lost addOrder response can be recovered after handover.
    if (row.reservation?.baseOrderId || (row.attemptedAt && row.target === remote)) {
      covered.push(row.movementId);
      return false;
    }
    return true;
  });
  const retry = pending.filter((row) => row.attemptedAt);
  // An unrelated change after an uncertain write is ambiguous. Never apply the delta again.
  if (retry.some((row) => row.baseBefore !== remote)) return keep;
  const target = remote + pending.reduce((sum, row) => sum + row.movement.change, 0);
  const stock = bounded(target + held);
  // Finish the exact previous request first. Later sales stay pending for the next run.
  const batch = retry.length ? retry : pending;
  const quantity = retry[0]?.target ?? target;
  if (!batch.length || quantity !== bounded(quantity)) return { stock, covered };
  return {
    stock,
    covered,
    delivery: { movementIds: batch.map((row) => row.movementId), target: quantity },
  };
}

export async function confirmStock(tx: Prisma.TransactionClient, movementIds: string[]) {
  if (!movementIds.length) return;
  await tx.baseStockOutbox.updateMany({
    where: { movementId: { in: movementIds }, confirmedAt: null },
    data: { confirmedAt: new Date() },
  });
}

/** Persist the preview or exact absolute request before any network I/O. */
export async function prepareStock(
  tx: Prisma.TransactionClient,
  plan: Plan,
  remote: number | null,
  enabled: boolean,
): Promise<Delivery | undefined> {
  if (plan.covered) await confirmStock(tx, plan.covered);
  if (!plan.delivery) return;
  const { movementIds, target } = plan.delivery;
  await tx.baseStockOutbox.updateMany({
    where: { movementId: { in: movementIds }, confirmedAt: null },
    data: { baseBefore: remote, target, attemptedAt: enabled ? new Date() : undefined },
  });
  return enabled ? plan.delivery : undefined;
}
