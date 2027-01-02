import type { Prisma, VisitPaymentCorrection } from '../generated/prisma/client';
import { visitParts, visitTender } from './visit-tender';

// A later payment replaces the live bill, never the one that earned the original commission.
export const originalBill = {
  omit: { reason: true, actorUserId: true, actorName: true },
  orderBy: { version: 'asc' },
  take: 1,
} as const;
type Bill = Omit<VisitPaymentCorrection, 'actorUserId' | 'actorName' | 'reason'>;
export const paidOrCorrected = {
  OR: [{ status: 'completed', paidAt: { not: null } }, { paymentCorrections: { some: {} } }],
} satisfies Prisma.AppointmentWhereInput;

function vouchers(bill: Bill) {
  return [
    { checkout: false, amountGrosze: bill.voucherGrosze },
    { checkout: true, amountGrosze: bill.checkoutVoucherGrosze },
  ];
}

export function asPosted<T extends { paymentCorrections: Bill[] }>(row: T): T {
  const bill = row.paymentCorrections[0];
  if (!bill) return row;
  return {
    ...row,
    version: bill.version,
    status: 'completed',
    paidAt: bill.paidAt,
    priceGrosze: bill.priceGrosze,
    listPriceGrosze: bill.listPriceGrosze,
    discountGrosze: bill.discountGrosze,
    checkoutMethod: bill.checkoutMethod,
    paymentMethod: bill.paymentMethod,
    splitCashGrosze: bill.splitCashGrosze,
    bonusServiceGrosze: bill.bonusServiceGrosze,
    bonusProductGrosze: bill.bonusProductGrosze,
    tipGrosze: bill.tipGrosze,
    tipMethod: bill.tipMethod,
    tipPaidOut: bill.tipPaidOut,
    serviceTaxGrosze: bill.serviceTaxGrosze,
    productTaxGrosze: bill.productTaxGrosze,
    serviceTaxRate: bill.serviceTaxRate,
    productTaxRate: bill.productTaxRate,
    voucherUses: vouchers(bill),
  };
}

/** Signed corrections are salon receipts, never new appointments or commission bases. */
export async function corrections(
  db: Prisma.TransactionClient,
  locationId: string,
  recordedAt: { gte: Date; lt: Date },
) {
  const rows = await db.visitPaymentCorrection.findMany({
    where: { locationId, recordedAt },
    include: {
      appointment: {
        select: {
          service: { select: { id: true, name: true } },
          staff: {
            select: {
              id: true,
              displayName: true,
              userId: true,
              commissionPermille: true,
              productCommissionPermille: true,
            },
          },
        },
      },
    },
    orderBy: [{ recordedAt: 'asc' }, { version: 'asc' }],
  });
  return rows.map((bill) => {
    const sign = bill.refunded ? -1 : 1;
    const tender = visitTender({
      ...bill,
      voucherUses: vouchers(bill),
      productSales: [{ quantity: 1, unitPriceGrosze: bill.productsGrosze }],
    });
    const parts = visitParts(bill, tender);
    // Split cash covers the sales tax last, like everywhere.
    const taxCash = bill.splitCashGrosze
      ? Math.min(tender.taxTender, Math.max(0, bill.splitCashGrosze - tender.received))
      : 0;
    const signed = (rows: typeof parts.service) =>
      rows.map(({ method, amount }) => ({ method, amount: sign * amount }));
    return {
      bill,
      service: sign * tender.service,
      products: sign * tender.products,
      received: sign * tender.received,
      bonus: sign * tender.bonus,
      voucher: sign * tender.voucher,
      productTender: sign * tender.productTender,
      tax: sign * (bill.serviceTaxGrosze + bill.productTaxGrosze),
      taxTender: sign * tender.taxTender,
      taxVoucher: sign * tender.taxVoucher,
      taxParts: signed(
        [
          {
            method: bill.paymentMethod ?? ('unknown' as const),
            amount: tender.taxTender - taxCash,
          },
          { method: 'cash' as const, amount: taxCash },
        ].filter((part) => part.amount > 0),
      ),
      tip: bill.checkoutMethod ? sign * bill.tipGrosze : 0,
      serviceParts: signed(parts.service),
      productParts: signed(parts.products),
    };
  });
}
