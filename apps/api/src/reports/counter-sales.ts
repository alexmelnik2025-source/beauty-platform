import type { PaymentMethod, Prisma } from '../generated/prisma/client';

/**
 * Products sold over the counter in a period, without a visit or an order. A sale belongs to the
 * day it was recorded and its money came by one method. Cancelled sales are not here. Sales tax
 * (USA) came by the same method; it is in no total here, only in `taxGrosze` and `taxByMethod`.
 */
export async function counterSales(
  db: Prisma.TransactionClient,
  locationId: string,
  period: { gte: Date; lt: Date },
  where: Prisma.CounterSaleWhereInput = {},
) {
  const rows = await db.counterSale.findMany({
    where: { ...where, locationId, cancelledAt: null, createdAt: period },
    select: {
      id: true,
      createdAt: true,
      paymentMethod: true,
      productTaxGrosze: true,
      createdByUserId: true,
      customer: { select: { name: true } },
      lines: {
        select: {
          id: true,
          name: true,
          quantity: true,
          unitPriceGrosze: true,
          unitCostGrosze: true,
          saleStaff: {
            select: {
              id: true,
              userId: true,
              displayName: true,
              commissionPermille: true,
              productCommissionPermille: true,
            },
          },
        },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const byMethod = new Map<PaymentMethod, number>();
  const taxByMethod = new Map<PaymentMethod, number>();
  let totalGrosze = 0;
  let taxGrosze = 0;
  const sales = rows.map((sale) => {
    const total = sale.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceGrosze, 0);
    byMethod.set(sale.paymentMethod, (byMethod.get(sale.paymentMethod) ?? 0) + total);
    totalGrosze += total;
    taxByMethod.set(
      sale.paymentMethod,
      (taxByMethod.get(sale.paymentMethod) ?? 0) + sale.productTaxGrosze,
    );
    taxGrosze += sale.productTaxGrosze;
    return { ...sale, totalGrosze: total };
  });
  return { sales, byMethod, totalGrosze, taxByMethod, taxGrosze };
}
