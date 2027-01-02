import type { Prisma } from '../generated/prisma/client';

type Interval = { staffId: string; start: Date; end: Date };

/** A single batched read, keyed by local IDs. No foreign calendar details leave the database. */
export function linkedIntervals(
  tx: Prisma.TransactionClient,
  staffIds: string[],
  from: Date,
  to: Date,
  now: Date,
) {
  if (!staffIds.length) return [];
  return tx.$queryRaw<Interval[]>`
    SELECT DISTINCT staff_id AS "staffId", start_at AS start, end_at AS "end"
    FROM linked_busy_interval
    WHERE staff_id = ANY(${staffIds}::uuid[])
      AND start_at < ${to} AND end_at > ${from}
      AND (expires_at IS NULL OR expires_at > ${now}) ORDER BY 1, 2, 3`;
}

/** Called after taking the calendar locks. Includes the service buffer and live holds. */
export async function linkedBusy(
  tx: Prisma.TransactionClient,
  target: { staffId: string } | { locationId: string },
  start: Date,
  end: Date,
): Promise<boolean> {
  const staffId = 'staffId' in target ? target.staffId : null;
  const locationId = 'locationId' in target ? target.locationId : null;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM linked_busy_interval
    WHERE (staff_id = ${staffId}::uuid OR location_id = ${locationId}::uuid)
      AND start_at < ${end} AND end_at > ${start}
      AND (expires_at IS NULL OR expires_at > statement_timestamp())
    LIMIT 1`;
  return rows.length > 0;
}
