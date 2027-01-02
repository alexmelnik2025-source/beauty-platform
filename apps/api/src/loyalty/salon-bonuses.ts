import type { LoyaltyProgram, Prisma } from '../generated/prisma/client';
import { addDays, localToday, zonedToInstant } from '../scheduling/time';

export const cashbackDefaults = {
  cashbackPercent: 5,
  validityMonths: 12,
  spendPercent: 30,
  minimumBalanceGrosze: 2000,
  spendServices: true,
  spendProducts: true,
  spendServiceIds: [] as string[],
  spendProductIds: [] as string[],
};

/** Clamp to the last day of the target calendar month (31 January + one month = February). */
export function bonusExpiry(months: number | null, earned = new Date()): Date | null {
  if (months === null) return null;
  const end = new Date(earned);
  end.setUTCMonth(end.getUTCMonth() + months + 1, 0);
  end.setUTCDate(Math.min(earned.getUTCDate(), end.getUTCDate()));
  return end;
}

/** The last valid date is the issue date plus N days. Expiry is exclusive. */
export function couponExpiry(days: number, zone: string, issuedAt: number): Date {
  const lastDay = addDays(localToday(issuedAt, zone), days);
  return new Date(zonedToInstant(lastDay, 1440, zone));
}

export type BonusVisit = {
  id: string;
  customerId: string | null;
  serviceId: string;
  priceGrosze: number;
  discountGrosze: number;
  location: { organizationId: string; currency: string };
};

/** What a payment with bonuses pays for: the service as far as they may, then the products. */
export const splitBonuses = (amountGrosze: number, serviceGrosze: number) => {
  const bonusServiceGrosze = Math.min(amountGrosze, serviceGrosze);
  return { bonusServiceGrosze, bonusProductGrosze: amountGrosze - bonusServiceGrosze };
};

export async function bonusAllocation(
  db: Prisma.TransactionClient,
  visit: BonusVisit,
  program: LoyaltyProgram,
  balance: number,
) {
  const zero = { service: 0, products: 0 };
  if (!program.enabled || balance <= 0 || balance < program.minimumBalanceGrosze) return zero;
  const [sales, vouchers] = await Promise.all([
    db.productSale.findMany({
      where: { appointmentId: visit.id },
      select: { productId: true, quantity: true, unitPriceGrosze: true },
    }),
    db.giftVoucherUse.aggregate({
      where: { appointmentId: visit.id, undoneAt: null },
      _sum: { amountGrosze: true },
    }),
  ]);
  const servicePrice = visit.priceGrosze - visit.discountGrosze;
  const voucherPaid = vouchers._sum.amountGrosze ?? 0;
  const eligibleService =
    program.spendServices &&
    (!program.spendServiceIds.length || program.spendServiceIds.includes(visit.serviceId))
      ? Math.max(0, servicePrice - voucherPaid)
      : 0;
  let products = 0;
  let eligibleProducts = 0;
  for (const sale of sales) {
    const price = sale.unitPriceGrosze * sale.quantity;
    products += price;
    if (
      program.spendProducts &&
      (!program.spendProductIds.length ||
        (sale.productId && program.spendProductIds.includes(sale.productId)))
    )
      eligibleProducts += price;
  }
  const cap = Math.min(
    balance,
    Math.floor(((servicePrice + products) * program.spendPercent) / 100),
  );
  const service = Math.min(eligibleService, cap);
  // What the vouchers paid over the service went for the products: they cost that much less now.
  const productsDue = products - Math.max(0, voucherPaid - servicePrice);
  return {
    service,
    products: Math.max(0, Math.min(eligibleProducts, cap - service, productsDue)),
  };
}
