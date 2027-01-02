import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Appointment, Location, Prisma } from '../generated/prisma/client';
import { localToday } from '../scheduling/time';

/** Called after the versioned update locks the visit, before checkout is undone. */
export async function recordCorrection(
  tx: Prisma.TransactionClient,
  visit: Appointment & { location: Location },
  actorUserId: string,
  action: 'refund' | 'no_show' | 'repayment',
  reason?: string,
) {
  const recordedAt = new Date();
  const tz = visit.location.timezone;
  if (localToday(+visit.startAt, tz).slice(0, 7) >= localToday(+recordedAt, tz).slice(0, 7)) return;

  const refunded = action !== 'repayment';
  if (action === 'refund' && !reason)
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'A refund reason is required',
      [{ path: 'reason', message: 'Required' }],
    );

  // A first late payment still belongs to the visit. Only a re-payment offsets a refund.
  if (
    !refunded &&
    !(await tx.visitPaymentCorrection.findFirst({
      where: { appointmentId: visit.id },
      select: { id: true },
    }))
  )
    return;

  const bill = refunded
    ? visit
    : await tx.appointment.findUniqueOrThrow({ where: { id: visit.id } });
  const [actor, sales, uses] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: actorUserId }, select: { name: true } }),
    tx.productSale.findMany({
      where: { appointmentId: visit.id },
      select: { quantity: true, unitPriceGrosze: true },
    }),
    tx.giftVoucherUse.findMany({
      where: { appointmentId: visit.id, undoneAt: null },
      select: { checkout: true, amountGrosze: true },
    }),
  ]);
  const voucher = (checkout: boolean) =>
    uses.reduce((sum, u) => sum + (u.checkout === checkout ? u.amountGrosze : 0), 0);
  await tx.visitPaymentCorrection.create({
    data: {
      locationId: visit.locationId,
      appointmentId: visit.id,
      version: visit.version,
      recordedAt,
      refunded,
      actorUserId,
      actorName: actor.name,
      reason: reason ?? action,
      paidAt: bill.paidAt!,
      paymentMethod: bill.paymentMethod,
      checkoutMethod: bill.checkoutMethod,
      priceGrosze: bill.priceGrosze,
      listPriceGrosze: bill.listPriceGrosze,
      discountGrosze: bill.discountGrosze,
      productsGrosze: sales.reduce((sum, s) => sum + s.quantity * s.unitPriceGrosze, 0),
      splitCashGrosze: bill.splitCashGrosze,
      bonusServiceGrosze: bill.bonusServiceGrosze,
      bonusProductGrosze: bill.bonusProductGrosze,
      voucherGrosze: voucher(false),
      checkoutVoucherGrosze: voucher(true),
      tipGrosze: bill.tipGrosze,
      tipMethod: bill.tipMethod,
      tipPaidOut: bill.tipPaidOut,
      serviceTaxGrosze: bill.serviceTaxGrosze,
      productTaxGrosze: bill.productTaxGrosze,
      serviceTaxRate: bill.serviceTaxRate,
      productTaxRate: bill.productTaxRate,
    },
  });
}
