import { commissionGrosze, permilleToPercent } from './commissions.service';
import type { ProductPaid } from './product-rates';
import type { SalonReport } from './reports.responses';
import { payBase } from './vat';

// Round the combined base of all sales in each month, never each product separately.
function productPay(
  sales: readonly ProductPaid[],
  closingRate: number,
  rateAt: (month: string) => number,
) {
  const bases = new Map<string, number>();
  for (const { month, gross, base } of sales) {
    if (gross) bases.set(month, (bases.get(month) ?? 0) + base);
  }
  let commission = 0;
  const applied = new Set<number>();
  for (const [month, base] of bases) {
    const rate = rateAt(month);
    applied.add(rate);
    commission += commissionGrosze(base, rate) ?? 0;
  }
  const permille = applied.size > 1 ? null : ([...applied][0] ?? closingRate);
  return { commission, permille };
}

/**
 * RP (08.12): "Zarobek właściciela / Wypłaty dla zespołu" — what each specialist is paid out and
 * what stays with the owner.
 *
 * - The commission is a share of what the specialist's paid visits brought (price minus
 *   discounts), rounded once to whole hundredths for the whole period (as in "Prowizje" and the
 *   payout CSV). No commission set → 0, everything stays with the owner.
 * - Tips are the specialist's: they are added to the payout and never to the owner.
 * - Owner's decision 08.12.2026: a separate "% od sprzedaży produktów" per specialist — the
 *   products sold at their visits in the period × that percent, rounded once per local month
 *   like the services' commission. 0 (the default) = none, the products stay with the owner.
 */
export function payouts(
  staff: {
    id: string;
    displayName: string;
    completed: number;
    revenueGrosze: number;
    commissionPermille: number | null;
    commissionGrosze?: number | null;
    commissionBase?: ReturnType<typeof payBase>;
    productCommissionPermille: number;
  }[],
  tipsByStaff: Map<string, number>,
  productsByStaff: Map<string, number> = new Map(),
  /** The same sales with what their percent is taken from: the full amount or without VAT. */
  productPaid = new Map<string, readonly ProductPaid[]>(
    [...productsByStaff].map(([id, gross]) => [id, [{ gross, base: gross, month: '' }]]),
  ),
  productRate?: (id: string, month: string, fallback: number) => number,
): SalonReport['payouts'] {
  return staff.map((s) => {
    const commission =
      s.commissionGrosze ?? commissionGrosze(s.revenueGrosze, s.commissionPermille) ?? 0;
    const products = productsByStaff.get(s.id) ?? 0;
    const sold = productPaid.get(s.id) ?? [];
    const { commission: productCommission, permille } = productPay(
      sold,
      s.productCommissionPermille,
      (month) =>
        productRate?.(s.id, month, s.productCommissionPermille) ?? s.productCommissionPermille,
    );
    const tips = tipsByStaff.get(s.id) ?? 0;
    return {
      staffId: s.id,
      name: s.displayName,
      servicesCount: s.completed,
      revenueGrosze: s.revenueGrosze,
      commissionPercent: permilleToPercent(s.commissionPermille),
      commissionBase: s.commissionBase,
      commissionGrosze: commission,
      productsGrosze: products,
      productCommissionPercent: permilleToPercent(permille),
      productCommissionBase: payBase(sold),
      productCommissionGrosze: productCommission,
      tipsGrosze: tips,
      payoutGrosze: commission + productCommission + tips,
    };
  });
}

/**
 * RP (08.12): revenue of paid visits − commissions on services + products sold − commissions on
 * products (owner 08.12.2026). Tips are the specialists'.
 */
export function ownerEarnings(
  revenueGrosze: number,
  productsGrosze: number,
  rows: { commissionGrosze: number; productCommissionGrosze?: number }[],
): number {
  return (
    revenueGrosze -
    rows.reduce((sum, r) => sum + r.commissionGrosze, 0) +
    productsGrosze -
    rows.reduce((sum, r) => sum + (r.productCommissionGrosze ?? 0), 0)
  );
}

type Ranked = SalonReport['servicesRanking']['best'][number];

const most = (a: Ranked, b: Ranked) =>
  b.completed - a.completed || b.revenueGrosze - a.revenueGrosze || a.name.localeCompare(b.name);
const fewest = (a: Ranked, b: Ranked) =>
  a.completed - b.completed || a.revenueGrosze - b.revenueGrosze || a.name.localeCompare(b.name);

/**
 * RP (08.12): "Najlepsze / Najsłabsze usługi" — by visits that took place, then revenue. The
 * weakest are only services sold at least once and not already among the best; services nobody
 * came for are `unsold` (filled by the caller from the price list).
 */
export function servicesRanking(
  services: Ranked[],
  size = 5,
): Omit<SalonReport['servicesRanking'], 'unsold'> {
  const sold = services
    .filter((s) => s.completed > 0)
    .map(({ id, name, completed, revenueGrosze }) => ({ id, name, completed, revenueGrosze }));
  const best = [...sold].sort(most).slice(0, size);
  const taken = new Set(best.map((s) => s.id));
  const worst = sold
    .filter((s) => !taken.has(s.id))
    .sort(fewest)
    .slice(0, size);
  return { best, worst };
}

/**
 * RP (08.12): the period's days grouped by day or by calendar month (YYYY-MM); a month cut by
 * the period counts only its days in the period.
 */
export function timeSeries(
  days: { date: string; completed: number; revenueGrosze: number }[],
  granularity: 'day' | 'month',
): SalonReport['series'] {
  if (granularity === 'day') {
    return days.map((d) => ({
      key: d.date,
      from: d.date,
      to: d.date,
      completed: d.completed,
      revenueGrosze: d.revenueGrosze,
    }));
  }
  const months = new Map<string, SalonReport['series'][number]>();
  for (const d of days) {
    const key = d.date.slice(0, 7);
    const point = months.get(key);
    if (point) {
      point.to = d.date;
      point.completed += d.completed;
      point.revenueGrosze += d.revenueGrosze;
    } else {
      months.set(key, {
        key,
        from: d.date,
        to: d.date,
        completed: d.completed,
        revenueGrosze: d.revenueGrosze,
      });
    }
  }
  return [...months.values()];
}
