import type { PaymentMethod, Prisma } from '../generated/prisma/client';

/**
 * Products sold over the counter in a period, without a visit or an order. A sale belongs to the
 * day it was recorded. The till reads only the cash/card/BLIK amounts, while reports also
 * count the voucher payment towards the full product revenue. Cancelled sales are not here. Sales tax
 * (USA) is in no total here, only in `taxGrosze` and `taxByMethod`. As at a visit, a voucher pays
 * for the products before their tax.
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
      voucherUse: { select: { amountGrosze: true } },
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
  const byMethod = new Map<PaymentMethod | 'voucher', number>();
  const taxByMethod = new Map<PaymentMethod | 'voucher', number>();
  let totalGrosze = 0;
  let taxGrosze = 0;
  const sales = rows.map((sale) => {
    const total = sale.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceGrosze, 0);
    const paid = sale.voucherUse?.amountGrosze ?? 0;
    const voucherGrosze = Math.min(paid, total);
    const voucherTax = paid - voucherGrosze;
    const remainder = total - voucherGrosze;
    const methods: (PaymentMethod | 'voucher')[] = [];
    if (voucherGrosze) {
      methods.push('voucher');
      byMethod.set('voucher', (byMethod.get('voucher') ?? 0) + voucherGrosze);
    }
    if (!voucherGrosze || remainder) {
      methods.push(sale.paymentMethod);
      byMethod.set(sale.paymentMethod, (byMethod.get(sale.paymentMethod) ?? 0) + remainder);
    }
    totalGrosze += total;
    const taxes = [
      ['voucher', voucherTax],
      [sale.paymentMethod, sale.productTaxGrosze - voucherTax],
    ] as const;
    for (const [method, tax] of taxes)
      if (tax) taxByMethod.set(method, (taxByMethod.get(method) ?? 0) + tax);
    taxGrosze += sale.productTaxGrosze;
    return { ...sale, totalGrosze: total, voucherGrosze: paid, methods };
  });
  return { sales, byMethod, totalGrosze, taxByMethod, taxGrosze };
}
