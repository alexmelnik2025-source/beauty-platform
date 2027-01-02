import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

// An alert can have up to 1,000 watched specialist/service pairs, removed by the cascade.
export const SEARCH_ALERT_BATCH = 100;

/** Expiry and the nightly age limit can overlap. Count only the rows actually removed,
 * in the same statement, without copying the person, free text or watched specialists. */
export async function archiveSearchAlerts(
  prisma: PrismaService,
  cutoff: { expiredBefore: Date } | { throughDate: string },
): Promise<number> {
  const due =
    'expiredBefore' in cutoff
      ? Prisma.sql`expires_at < ${cutoff.expiredBefore} ORDER BY expires_at, id`
      : Prisma.sql`date <= ${cutoff.throughDate}::date ORDER BY date, id`;
  const [result] = await prisma.$queryRaw<{ count: number }[]>`
    WITH archived AS (
      DELETE FROM search_alert WHERE id IN (
        SELECT id FROM search_alert WHERE ${due}
        LIMIT ${SEARCH_ALERT_BATCH} FOR UPDATE SKIP LOCKED
      )
      RETURNING date, status, locale, notified_at IS NOT NULL AS notified
    ), totals AS (
      INSERT INTO search_alert_stat (date, status, locale, notified, count)
      SELECT date, status, locale, notified, count(*)::int FROM archived
      GROUP BY date, status, locale, notified ORDER BY date, status, locale, notified
      ON CONFLICT (date, status, locale, notified) DO UPDATE
      SET count = search_alert_stat.count + EXCLUDED.count
    )
    SELECT count(*)::int AS count FROM archived`;
  return result!.count;
}
