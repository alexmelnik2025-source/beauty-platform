import type { LoyaltyTier, LoyaltyTierBasis, Prisma } from '../generated/prisma/client';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';

export interface TierStatus {
  basis: LoyaltyTierBasis;
  periodDays: number;
  /** Paid visits, or what the client paid (hundredths), in the period. */
  value: number;
  /** basis 'spend': the currency of value, threshold and missing. */
  currency?: string;
  current: { name: string; discountPercent: number; bonusTenths?: number } | null;
  next: { name: string; threshold: number; missing: number } | null;
}

/** What the rules below need of a tier. Without `bonusTenths` it is ×1. */
type Tier = Pick<LoyaltyTier, 'name' | 'threshold' | 'discountPercent'> &
  Partial<Pick<LoyaltyTier, 'bonusTenths'>>;

/** The highest tier reached and the next one, for a value (tiers in any order). */
export function tierFor(tiers: Tier[], value: number): Pick<TierStatus, 'current' | 'next'> {
  const sorted = [...tiers].sort((a, b) => a.threshold - b.threshold);
  const reached = sorted.filter((t) => t.threshold <= value).at(-1);
  const next = sorted.find((t) => t.threshold > value);
  return {
    current: reached
      ? {
          name: reached.name,
          discountPercent: reached.discountPercent,
          bonusTenths: reached.bonusTenths,
        }
      : null,
    next: next
      ? { name: next.name, threshold: next.threshold, missing: next.threshold - value }
      : null,
  };
}

/**
 * Owner 16.12.2026: what a visit earns in a tier that gives more bonuses, rounded down to a whole
 * hundredth like the cashback itself. In tenths, so that nothing is counted in fractions.
 */
export const tierBonus = (base: number, bonusTenths: number): number =>
  Math.floor((base * bonusTenths) / 10);

/** Keep the inclusive cutoff at the same local time, even across a clock change. */
function periodStart(now: Date, days: number, timezone: string): Date {
  const { date, minute } = instantToLocal(now.getTime(), timezone);
  const start = zonedToInstant(addDays(date, -days), minute, timezone);
  return new Date(start + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds());
}

/**
 * A client's tier in the salon (task 10e): paid, "came" visits over the last periodDays — or
 * what they paid for them after coupons. `currency` is the one of the branch where the tier is
 * used: only money spent in it counts there. No tier for an erased card, even at threshold zero.
 * `except`: a visit that does not count, so that one being paid earns by the tier the client had
 * (and saw) before it.
 */
export async function tierStatus(
  db: Prisma.TransactionClient,
  program: {
    organizationId: string;
    tierBasis: LoyaltyTierBasis;
    tierPeriodDays: number;
    tiers: Tier[];
  },
  customerId: string,
  now = new Date(),
  currency?: string,
  except?: string,
): Promise<TierStatus | null> {
  if (program.tiers.length === 0) return null;
  const zones = await db.location.findMany({
    where: {
      organizationId: program.organizationId,
      organization: { customers: { some: { id: customerId, anonymizedAt: null } } },
    },
    select: { timezone: true, currency: true },
    distinct: ['timezone', 'currency'],
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!zones.length) return null;
  const sums = (places: typeof zones) =>
    db.appointment.aggregate({
      where: {
        customerId,
        ...(except ? { id: { not: except } } : {}),
        status: 'completed',
        paidAt: { not: null },
        OR: places.map((place) => ({
          location: { organizationId: program.organizationId, ...place },
          startAt: { gte: periodStart(now, program.tierPeriodDays, place.timezone) },
        })),
      },
      _count: { _all: true },
      _sum: { priceGrosze: true, discountGrosze: true },
    });
  const { tierBasis: basis, tierPeriodDays: periodDays, tiers } = program;
  if (basis === 'visits') {
    const value = (await sums(zones))._count._all;
    return { basis, periodDays, value, ...tierFor(tiers, value) };
  }
  // Money of different currencies is never added up. A card for the whole company shows the one
  // the client spent most in.
  let best: { value: number; currency: string } | undefined;
  for (const each of currency ? [currency] : new Set(zones.map((z) => z.currency))) {
    const { _sum } = await sums(zones.filter((z) => z.currency === each));
    const value = (_sum.priceGrosze ?? 0) - (_sum.discountGrosze ?? 0);
    if (!best || value > best.value) best = { value, currency: each };
  }
  return { basis, periodDays, ...best!, ...tierFor(tiers, best!.value) };
}
