import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Appointment, Prisma } from '../generated/prisma/client';

/** The cancellation already holds the appointment row, which redeem() locks before charging. */
export async function refundVisitVouchers(
  tx: Prisma.TransactionClient,
  visit: Pick<Appointment, 'id' | 'locationId'>,
  userId: string | null,
): Promise<number> {
  // Compete with manual undo on the same marker. Only credit rows this transaction changed.
  const uses = await tx.giftVoucherUse.updateManyAndReturn({
    where: {
      appointmentId: visit.id,
      undoneAt: null,
      // Checkout is reversed with the paid visit. A void voucher cannot be credited by undoUse.
      checkout: false,
      voucher: { locationId: visit.locationId, cancelledAt: null },
    },
    data: { undoneAt: new Date(), undoneByUserId: userId },
    select: { voucherId: true, amountGrosze: true },
  });
  const refunds = new Map<string, number>();
  for (const { voucherId, amountGrosze } of uses) {
    refunds.set(voucherId, (refunds.get(voucherId) ?? 0) + amountGrosze);
  }

  // Two visits can share several vouchers. Lock them in the same order.
  let total = 0;
  for (const [id, amount] of [...refunds].sort(([a], [b]) => a.localeCompare(b))) {
    const restored = await tx.giftVoucher.updateMany({
      where: { id, locationId: visit.locationId, cancelledAt: null },
      data: { balanceGrosze: { increment: amount } },
    });
    if (!restored.count) {
      throw new AppException(HttpStatus.CONFLICT, 'VOUCHER_CANCELLED', 'The voucher was cancelled');
    }
    total += amount;
  }
  return total;
}
