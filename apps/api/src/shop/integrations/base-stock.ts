import { isDeepStrictEqual } from 'node:util';
import type { BaseStockMaster, Prisma } from '../../generated/prisma/client';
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
type Destination = { id: string; warehouseId: string; stockMaster?: BaseStockMaster };
type Delivery = { movementIds: string[]; target: number };
type Plan = {
  stock: number | null;
  delivery?: Delivery;
  covered?: string[];
  /** N67: the pieces the salon should have by the count of Base; left out = not known now. */
  expected?: number;
};

const bounded = (n: number) => Math.max(0, Math.min(100_000, n));

type Pending = {
  integrationId: string | null;
  warehouseId: string | null;
  externalRef: string;
  attemptedAt: Date | null;
  baseBefore: number | null;
  change: number | null;
  movement: { change: number; quantityAfter: number | null };
};

const delta = (row: Pick<Pending, 'change' | 'movement'>) => row.change ?? row.movement.change;

/** Written for another account or warehouse, or while the salon did not count the product. */
const foreign = (row: Pending, connection: Destination, externalRef: string | null) =>
  row.integrationId !== connection.id ||
  row.warehouseId !== connection.warehouseId ||
  row.externalRef !== externalRef ||
  row.movement.quantityAfter === null;

/** N67: nobody can tell any more whether Base has this movement: a person chooses the count. */
export const unclear = (
  row: Pending,
  connection: Destination,
  externalRef: string | null,
  remote: number,
) =>
  foreign(row, connection, externalRef) || (row.attemptedAt !== null && row.baseBefore !== remote);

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
  const held = reservations.reduce((sum, r) => sum + r.quantity, 0);
  const expectedWith = (rows: typeof baseStockOutbox) =>
    bounded(
      (remote ?? 0) +
        held +
        rows
          .filter(
            (row) =>
              !row.reservation?.baseOrderId &&
              !unclear(row, connection, current.externalRef, remote ?? 0) &&
              !(row.attemptedAt && row.target === remote),
          )
          .reduce((sum, row) => sum + delta(row), 0),
    );
  if (baseStockOutbox.some((row) => foreign(row, connection, current.externalRef)))
    return remote === null ? keep : { ...keep, expected: expectedWith(baseStockOutbox) };
  if (remote === null) return baseStockOutbox.length ? keep : { stock: null };

  // While nothing is sent to Base, people correct it there by hand. Once both counts agree,
  // the movements so far are in Base too and must not be applied to its later counts.
  const moved = baseStockOutbox.reduce((sum, row) => sum + delta(row), 0);
  if (!writesEnabled && moved && remote + held === stockQuantity)
    return {
      ...keep,
      covered: baseStockOutbox.map((row) => row.movementId),
      expected: stockQuantity,
    };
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
  if (retry.some((row) => row.baseBefore !== remote))
    return { ...keep, expected: expectedWith(pending) };
  const target = remote + pending.reduce((sum, row) => sum + delta(row), 0);
  const expected = bounded(target + held);
  // Where the salon counts, another count in Base is shown to a person and changes nothing.
  const stock = connection.stockMaster === 'vibni' ? stockQuantity : expected;
  // Finish the exact previous request first. Later sales stay pending for the next run.
  const batch = retry.length ? retry : pending;
  const quantity = retry[0]?.target ?? target;
  if (!batch.length || quantity !== bounded(quantity)) return { stock, expected, covered };
  return {
    stock,
    expected,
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
    data: {
      baseBefore: remote,
      target,
      ...(enabled ? { attemptedAt: new Date(), attempts: { increment: 1 } } : {}),
    },
  });
  return enabled ? plan.delivery : undefined;
}

/** N67 "Nie zgadza się": remembers how far the salon's count is from the one Base leads to. */
export async function recordGap(
  tx: Prisma.TransactionClient,
  productId: string,
  integrationId: string,
  remote: number,
  stock: number | null,
  expected: number | undefined,
) {
  if (expected === undefined) return;
  const gap = stock === null ? 0 : stock - expected;
  if (!gap) {
    await tx.baseStockGap.deleteMany({ where: { productId } });
    return;
  }
  const data = { integrationId, gap, remote, checkedAt: new Date() };
  await tx.baseStockGap.upsert({
    where: { productId },
    create: { productId, ...data },
    update: data,
  });
}
