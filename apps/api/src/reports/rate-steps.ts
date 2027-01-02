import { asPosted, originalBill, paidOrCorrected } from './payment-corrections';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, zonedToInstant } from '../scheduling/time';
import type { VatHistory } from './vat';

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
      // These visits can still be completed, corrected or paid again after a rate change.
      status: { in: ['confirmed', 'completed', 'no_show'] },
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

/** What visits brought: `gross` counts towards the thresholds, the percent is taken from `base`. */
export type Paid = { gross: number; base: number };
type Paids = number | readonly Paid[];
const list = (paid: Paids) => (typeof paid === 'number' ? [{ gross: paid, base: paid }] : paid);
export const sumBase = (paid: readonly Paid[]) => paid.reduce((sum, p) => sum + p.base, 0);

/** The pay, in thousandths, of a visit coming after `before`, when each step pays its own part. */
function marginalPay(steps: Step[], before: number, { gross, base }: Paid) {
  const parts: { amount: number; permille: number | null }[] = [];
  steps.forEach((step, i) => {
    const to = Math.min(before + gross, steps[i + 1]?.fromGrosze ?? Infinity);
    const amount = to - Math.max(before, step.fromGrosze);
    if (amount > 0) parts.push({ amount, permille: step.permille });
  });
  if (parts.length <= 1) {
    const permille = parts[0]?.permille ?? null;
    return { weight: base * (permille ?? 0), permille };
  }
  const weight = parts.reduce((sum, part) => sum + part.amount * (part.permille ?? 0), 0);
  return { weight: base === gross ? weight : (weight * base) / gross, permille: null };
}

function monthlyPay(steps: Step[], paid: readonly Paid[]) {
  if (steps.length === 1) {
    const { permille } = steps[0]!;
    return { permille, amount: Math.round((sumBase(paid) * (permille ?? 0)) / 1000) };
  }
  let gross = 0;
  let weight = 0;
  for (const visit of paid) {
    if (!steps[0]!.wholeMonth) weight += marginalPay(steps, gross, visit).weight;
    gross += visit.gross;
  }
  const { permille } = steps.findLast((step) => step.fromGrosze <= gross) ?? steps[0]!;
  if (steps[0]!.wholeMonth) weight = sumBase(paid) * (permille ?? 0);
  return { permille, amount: Math.round(weight / 1000) };
}

// Subtract rounded month-to-date amounts so all the days add up to the month,
// even when one day crosses several thresholds or earns fractions of a grosz.
export function servicePay(steps: Step[], before: Paids, revenue: Paids) {
  const earlier = list(before);
  const start = monthlyPay(steps, earlier);
  const end = monthlyPay(steps, [...earlier, ...list(revenue)]);
  const topUp =
    steps[0]!.wholeMonth && end.permille !== start.permille
      ? Math.round((sumBase(earlier) * (end.permille ?? 0)) / 1000) - start.amount
      : 0;
  return { permille: end.permille, commission: end.amount - start.amount, topUp };
}

/** Each visit's unrounded part of `servicePay` without the top-up, and its percent if it has one. */
function payShares(steps: Step[], before: readonly Paid[], revenue: readonly Paid[]) {
  let gross = before.reduce((sum, visit) => sum + visit.gross, 0);
  const { permille } = monthlyPay(steps, [...before, ...revenue]);
  return revenue.map((visit) => {
    if (steps[0]!.wholeMonth) return { permille, weight: visit.base * (permille ?? 0) };
    const share = marginalPay(steps, gross, visit);
    gross += visit.gross;
    return share;
  });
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
  const rows = await prisma.appointment.findMany({
    where: {
      locationId,
      staffId: { in: staffIds },
      ...paidOrCorrected,
      startAt: {
        gte: new Date(zonedToInstant(first, 0, timezone)),
        lt: new Date(zonedToInstant(until, 0, timezone)),
      },
    },
    select: {
      staffId: true,
      priceGrosze: true,
      discountGrosze: true,
      paymentCorrections: originalBill,
    },
  });
  for (const row of rows.map(asPosted))
    totals.set(row.staffId, (totals.get(row.staffId) ?? 0) + row.priceGrosze - row.discountGrosze);
  return totals;
}

// The original fixed rate remains the fallback before the first stepped month.
export async function rateHistory(
  prisma: Pick<Prisma.TransactionClient, '$queryRaw'>,
  staffIds: string[],
  to: string,
) {
  // Treat a fixed rate as a single step before any dated plan. It needs the
  // same month-to-date rounding, even for staff who never changed rates.
  const byStaff = new Map<string, Map<string, Step[]>>();
  if (staffIds.length) {
    const rows = await prisma.$queryRaw<StoredStep[]>`
      SELECT staff_id AS "staffId", from_month AS "fromMonth", from_grosze AS "fromGrosze",
             permille, whole_month AS "wholeMonth"
      FROM payroll.staff_rate_step
      WHERE staff_id = ANY(${staffIds}::uuid[]) AND from_month <= ${to.slice(0, 7)}
      UNION ALL
      SELECT id, '', 0, commission_permille, false FROM staff_member
      WHERE id = ANY(${staffIds}::uuid[]) AND commission_permille IS NOT NULL
      ORDER BY "fromMonth" DESC, "fromGrosze" ASC`;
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

/** The paid visits of the month before `until`, oldest first. */
async function openingVisits(
  prisma: PrismaService,
  locationId: string,
  staffIds: string[],
  timezone: string,
  until: string,
  rules: VatHistory,
) {
  const visits = new Map<string, Paid[]>();
  const first = until.slice(0, 7) + '-01';
  if (!staffIds.length || first === until) return visits;
  const rows = await prisma.appointment.findMany({
    where: {
      locationId,
      staffId: { in: staffIds },
      ...paidOrCorrected,
      startAt: {
        gte: new Date(zonedToInstant(first, 0, timezone)),
        lt: new Date(zonedToInstant(until, 0, timezone)),
      },
    },
    select: {
      paymentCorrections: originalBill,
      staffId: true,
      startAt: true,
      priceGrosze: true,
      discountGrosze: true,
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  for (const row of rows.map(asPosted)) {
    const date = instantToLocal(row.startAt.getTime(), timezone).date;
    const paid = rules(date).service(row.priceGrosze - row.discountGrosze);
    const prior = visits.get(row.staffId) ?? [];
    prior.push(paid);
    visits.set(row.staffId, prior);
  }
  return visits;
}

export async function periodRates(
  prisma: PrismaService,
  locationId: string,
  staffIds: string[],
  timezone: string,
  from: string,
  to: string,
  rules: VatHistory,
) {
  const history = await rateHistory(prisma, staffIds, to);
  const first = from.slice(0, 7);
  const last = to.slice(0, 7);
  const earning = staffIds.filter((id) => history(id, first)?.[0]?.permille != null);
  const opening = await openingVisits(prisma, locationId, earning, timezone, from, rules);
  const before = (id: string, month: string) => (month === first ? (opening.get(id) ?? []) : []);
  function calculate(id: string, month: string, revenue: Paid[], offset: Paid[] = []) {
    const steps = history(id, month);
    if (!steps) return undefined;
    const pay = servicePay(steps, [...before(id, month), ...offset], revenue);
    return { ...pay, commission: pay.permille === null ? null : pay.commission };
  }

  function shares(id: string, month: string, revenue: Paid[]) {
    const steps = history(id, month);
    return steps && payShares(steps, before(id, month), revenue);
  }

  // `permille` is null when no single percent of the period's revenue gives the commission.
  function period(id: string, original: number | null, months: Map<string, Paid[]>) {
    const end = calculate(id, last, months.get(last) ?? []);
    if (!end) return end;
    let commission = end.commission;
    const applied = new Set<number | null>();
    for (const [month, revenue] of months) {
      const result = month === last ? end : calculate(id, month, revenue);
      if (month !== last) {
        const amount = result
          ? result.commission
          : original === null
            ? null
            : Math.round((sumBase(revenue) * original) / 1000);
        if (amount !== null) commission = (commission ?? 0) + amount;
      }
      // The day's closing step can differ from the rate on the last grosz.
      // Use the actual brackets, since rounding can hide a split payment.
      const gross = revenue.reduce((sum, visit) => sum + visit.gross, 0);
      if (!gross) continue;
      const steps = history(id, month);
      if (!steps) applied.add(original);
      else if (steps[0]!.wholeMonth) applied.add(result?.topUp ? null : result!.permille);
      else {
        const prior = before(id, month).reduce((sum, visit) => sum + visit.gross, 0);
        applied.add(marginalPay(steps, prior, { gross, base: gross }).permille);
      }
    }
    const permille =
      applied.size === 0 ? end.permille : applied.size === 1 ? [...applied][0]! : null;
    return { ...end, permille, commission };
  }
  /** Whether the percent depends on the month's revenue: a fixed rate is a single step. */
  const stepped = (id: string, month: string) => (history(id, month)?.length ?? 0) > 1;
  return { calculate, period, shares, stepped };
}
