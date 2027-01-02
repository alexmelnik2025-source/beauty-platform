import { AsyncLocalStorage } from 'node:async_hooks';
import { AppException } from '../../common/app-exception';
import type { BaseStockMaster, Prisma, ShopSyncRun } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export const notConnected = () =>
  new AppException(409, 'BASE_NOT_CONNECTED', 'Connect Base with its API token first');

type RunSource = {
  runId: string;
  tokenCiphertext: string;
  inventoryId: string;
  warehouseId: string;
};

// The shared product writer passes only the integration id. Carry the original run
// through its transaction retries, separately for each concurrent import.
export const importRun = new AsyncLocalStorage<RunSource>();

// Lock only for the local write. Neither a replaced token nor a timed-out run
// may apply a late Base reply, even if the integration id is still the same.
export async function lockConnection(
  tx: Prisma.TransactionClient,
  integrationId: string,
  source = importRun.getStore(),
) {
  if (!source) throw notConnected();
  const [row] = await tx.$queryRaw<{ id: string; stockMaster: BaseStockMaster }[]>`
    SELECT i.id, i.stock_master AS "stockMaster" FROM shop_integration i JOIN shop_sync_run r ON r.integration_id = i.id
    WHERE i.id = ${integrationId}::uuid AND i.token_ciphertext = ${source.tokenCiphertext}
      AND i.inventory_id = ${source.inventoryId} AND i.warehouse_id = ${source.warehouseId}
      AND r.id = ${source.runId}::uuid AND r.finished_at IS NULL
    FOR SHARE`;
  if (!row) throw notConnected();
  return row;
}

/** Runs kept in the log of one integration. */
const KEEP_RUNS = 100;

/** Closes a run of the log (with the error, if any) and keeps only the latest runs. */
export async function closeRun(
  prisma: PrismaService,
  runId: string,
  counts: { checked?: number; changed?: number; missing?: number },
  error?: unknown,
): Promise<ShopSyncRun | null> {
  const failed = error === undefined ? null : error;
  const [run] = await prisma.shopSyncRun.updateManyAndReturn({
    where: { id: runId, finishedAt: null },
    data: {
      ...counts,
      finishedAt: new Date(),
      errorCode: failed ? (failed instanceof AppException ? failed.code : 'INTERNAL') : null,
      errorMessage: failed
        ? (failed instanceof Error ? failed.message : String(failed)).slice(0, 300)
        : null,
    },
  });
  // Preserve a timeout recorded by another worker. Disconnect cascades to runs.
  if (!run) return prisma.shopSyncRun.findUnique({ where: { id: runId } });
  const old = await prisma.shopSyncRun.findMany({
    where: { integrationId: run.integrationId },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    skip: KEEP_RUNS,
    select: { id: true },
  });
  if (old.length > 0) {
    await prisma.shopSyncRun.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  }
  return run;
}
