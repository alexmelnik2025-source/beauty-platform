import type { Prisma } from '../generated/prisma/client';
import type { Paid } from './rate-steps';

/** The caller holds the staff row lock. Keep the current rate for the catalogue and rate editor. */
export async function saveProductRate(
  tx: Prisma.TransactionClient,
  staffId: string,
  month: string,
  previous: number,
  permille: number,
) {
  // Staff created after the migration need the same baseline on their first edit.
  await tx.$executeRaw`INSERT INTO payroll.staff_product_rate (staff_id, from_month, permille)
    VALUES (${staffId}::uuid, '0001-01', ${previous}), (${staffId}::uuid, ${month}, ${permille})
    ON CONFLICT (staff_id, from_month) DO UPDATE SET permille = EXCLUDED.permille
    WHERE EXCLUDED.from_month = ${month}`;
  await tx.staffMember.update({
    where: { id: staffId },
    data: { productCommissionPermille: permille },
  });
}

type Rate = { staffId: string; fromMonth: string; permille: number };

export async function productRateHistory(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  ids: string[],
  to: string,
) {
  const history = new Map<string, Rate[]>();
  if (ids.length) {
    const rows = await db.$queryRaw<Rate[]>`
      SELECT staff_id AS "staffId", from_month AS "fromMonth", permille
      FROM payroll.staff_product_rate
      WHERE staff_id = ANY(${ids}::uuid[]) AND from_month <= ${to.slice(0, 7)}
      ORDER BY from_month DESC`;
    for (const row of rows) {
      const rates = history.get(row.staffId) ?? [];
      rates.push(row);
      history.set(row.staffId, rates);
    }
  }
  return (id: string, month: string, fallback: number) =>
    history.get(id)?.find((r) => r.fromMonth <= month)?.permille ?? fallback;
}

export type ProductPaid = Paid & { month: string };
