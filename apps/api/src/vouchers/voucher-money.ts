import type { PaymentMethod, Prisma } from '../generated/prisma/client';

/**
 * What selling gift vouchers brought in a period, by how they were paid. A cancelled voucher gives
 * back only what was left on it: the part already used was paid for. The money leaves on the day
 * it was cancelled, so the day of the sale keeps what its till really had. Once cancelled, the
 * balance of a voucher no longer changes. `paidOut` is the part of `grosze` given back in cash that
 * is also a movement of the till.
 */
export async function voucherMoney(
  db: Pick<Prisma.TransactionClient, 'giftVoucher'>,
  locationId: string,
  period: { gte: Date; lt: Date },
): Promise<Map<PaymentMethod | null, { sold: number; grosze: number; paidOut: number }>> {
  const [sold, cancelled] = await Promise.all([
    db.giftVoucher.groupBy({
      by: ['paymentMethod'],
      where: { locationId, createdAt: period },
      _count: { _all: true },
      _sum: { amountGrosze: true },
    }),
    db.giftVoucher.findMany({
      where: { locationId, cancelledAt: period },
      select: {
        paymentMethod: true,
        balanceGrosze: true,
        amountGrosze: true,
        refundGrosze: true,
        createdAt: true,
      },
    }),
  ]);
  const result = new Map(
    sold.map((g) => [
      g.paymentMethod,
      { sold: g._count._all, grosze: g._sum.amountGrosze ?? 0, paidOut: 0 },
    ]),
  );
  for (const v of cancelled) {
    const row = result.get(v.paymentMethod) ?? { sold: 0, grosze: 0, paidOut: 0 };
    row.grosze -= v.balanceGrosze;
    if (v.paymentMethod === 'cash') row.paidOut += v.refundGrosze ?? 0;
    // Sold by mistake and taken back unused the same day: as if it never happened.
    if (v.createdAt >= period.gte && v.balanceGrosze === v.amountGrosze) row.sold -= 1;
    result.set(v.paymentMethod, row);
  }
  return result;
}
