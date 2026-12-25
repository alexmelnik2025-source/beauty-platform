import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { zonedToInstant } from '../scheduling/time';

type Step = { fromGrosze: number; permille: number | null; wholeMonth: boolean };
type StoredStep = Step & { staffId: string; fromMonth: string };

// Keep the legacy fixed rate only while changing it cannot affect past payouts.
export async function needsRateHistory(
  tx: Prisma.TransactionClient,
  staffId: string,
  month: string,
  timezone: string,
) {
  const prior = await tx.$queryRaw<{ staff_id: string }[]>`
    SELECT staff_id FROM payroll.staff_rate_step WHERE staff_id=${staffId}::uuid LIMIT 1`;
  if (prior.length) return true;
  return !!(await tx.appointment.findFirst({
    where: {
      staffId,
      status: 'completed',
      paidAt: { not: null },
      startAt: { lt: new Date(zonedToInstant(month + '-01', 0, timezone)) },
    },
    select: { id: true },
  }));
}

export async function saveSteps(
  tx: Prisma.TransactionClient,
  staffId: string,
  fromMonth: string,
  steps: Step[],
) {
  // The caller holds the specialist row lock. Older months remain immutable.
  await tx.$executeRaw`DELETE FROM payroll.staff_rate_step WHERE staff_id=${staffId}::uuid AND from_month=${fromMonth}`;
  const values = steps.map(
    (s) =>
      Prisma.sql`(${staffId}::uuid,${fromMonth},${s.fromGrosze},${s.permille},${s.wholeMonth})`,
  );
  await tx.$executeRaw`INSERT INTO payroll.staff_rate_step (staff_id,from_month,from_grosze,permille,whole_month)
    VALUES ${Prisma.join(values)}`;
}

function monthlyPay(steps: Step[], revenue: number) {
  let weighted = 0;
  let current = steps[0]!;
  for (const step of steps) {
    if (step.fromGrosze > revenue) break;
    weighted += (step.fromGrosze - current.fromGrosze) * (current.permille ?? 0);
    current = step;
  }
  const permille = current.permille;
  const amount = current.wholeMonth
    ? revenue * (permille ?? 0)
    : weighted + (revenue - current.fromGrosze) * (permille ?? 0);
  return { permille, amount: Math.round(amount / 1000) };
}

// Subtract rounded month-to-date amounts so all the days add up to the month,
// even when one day crosses several thresholds or earns fractions of a grosz.
export function servicePay(steps: Step[], before: number, revenue: number) {
  const start = monthlyPay(steps, before);
  const end = monthlyPay(steps, before + revenue);
  const topUp =
    steps[0]!.wholeMonth && end.permille !== start.permille
      ? Math.round((before * (end.permille ?? 0)) / 1000) - start.amount
      : 0;
  return { permille: end.permille, commission: end.amount - start.amount, topUp };
}

export async function serviceRevenue(
  prisma: PrismaService,
  locationId: string,
  staffIds: string[],
  timezone: string,
  until: string,
  month = until.slice(0, 7),
) {
  const first = month + '-01';
  const totals = new Map<string, number>();
  if (!staffIds.length || first === until) return totals;
  const rows = await prisma.appointment.groupBy({
    by: ['staffId'],
    where: {
      locationId,
      staffId: { in: staffIds },
      status: 'completed',
      paidAt: { not: null },
      startAt: {
        gte: new Date(zonedToInstant(first, 0, timezone)),
        lt: new Date(zonedToInstant(until, 0, timezone)),
      },
    },
    _sum: { priceGrosze: true, discountGrosze: true },
  });
  for (const row of rows)
    totals.set(row.staffId, (row._sum.priceGrosze ?? 0) - (row._sum.discountGrosze ?? 0));
  return totals;
}

// The original fixed rate remains the fallback before the first stepped month.
export async function rateHistory(
  prisma: Pick<Prisma.TransactionClient, '$queryRaw'>,
  staffIds: string[],
  to: string,
) {
  const byStaff = new Map<string, Map<string, Step[]>>();
  if (staffIds.length) {
    const rows = await prisma.$queryRaw<StoredStep[]>`
      SELECT staff_id AS "staffId", from_month AS "fromMonth", from_grosze AS "fromGrosze",
             permille, whole_month AS "wholeMonth"
      FROM payroll.staff_rate_step
      WHERE staff_id = ANY(${staffIds}::uuid[]) AND from_month <= ${to.slice(0, 7)}
      ORDER BY from_month DESC, from_grosze ASC`;
    for (const row of rows) {
      const months = byStaff.get(row.staffId) ?? new Map<string, Step[]>();
      const steps = months.get(row.fromMonth) ?? [];
      steps.push(row);
      months.set(row.fromMonth, steps);
      byStaff.set(row.staffId, months);
    }
  }
  return (id: string, month: string) => {
    for (const [effective, steps] of byStaff.get(id) ?? []) {
      if (effective <= month) return steps;
    }
    return undefined;
  };
}

export async function periodRates(
  prisma: PrismaService,
  locationId: string,
  staffIds: string[],
  timezone: string,
  from: string,
  to: string,
) {
  const history = await rateHistory(prisma, staffIds, to);
  const first = from.slice(0, 7);
  const last = to.slice(0, 7);
  const stepped = staffIds.filter((id) => (history(id, first)?.length ?? 0) > 1);
  const opening = await serviceRevenue(prisma, locationId, stepped, timezone, from);
  function calculate(id: string, month: string, revenue: number, offset = 0) {
    const steps = history(id, month);
    if (!steps) return undefined;
    const before = month === first ? (opening.get(id) ?? 0) : 0;
    const pay = servicePay(steps, before + offset, revenue);
    return { ...pay, commission: pay.permille === null ? null : pay.commission };
  }

  // `permille` is null when no single percent of the period's revenue gives the commission.
  function period(id: string, original: number | null, months: Map<string, number>) {
    const end = calculate(id, last, months.get(last) ?? 0);
    if (!end) return end;
    let commission = end.commission;
    for (const [month, revenue] of months) {
      if (month === last) continue;
      const result = calculate(id, month, revenue);
      const amount = result
        ? result.commission
        : original === null
          ? null
          : Math.round((revenue * original) / 1000);
      if (amount !== null) commission = (commission ?? 0) + amount;
    }
    // Every month is rounded on its own, so one percent may differ by a grosz a month.
    const revenue = [...months.values()].reduce((sum, amount) => sum + amount, 0);
    const exact = (revenue * (end.permille ?? 0)) / 1000;
    const single = Math.abs((commission ?? 0) - exact) <= Math.max(1, months.size);
    return { ...end, permille: single ? end.permille : null, commission };
  }
  return { calculate, period };
}
