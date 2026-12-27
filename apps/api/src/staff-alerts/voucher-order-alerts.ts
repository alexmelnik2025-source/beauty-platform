import type { NotificationData } from '../common/system.responses';
import type { GiftVoucherOrder, Location, Prisma } from '../generated/prisma/client';
import { membershipPermissions } from '../organizations/permissions';
import { instantToLocal } from '../scheduling/time';

/** False once it is paid, cancelled or expired: a late push must not call the salon to it. */
export async function voucherOrderStillWaiting(db: Prisma.TransactionClient, data: unknown) {
  const { voucherOrder } = data as NotificationData;
  const row = await db.giftVoucherOrder.findUnique({
    where: { id: voucherOrder!.id },
    select: { status: true, expiresAt: true },
  });
  return row?.status === 'waiting' && row.expiresAt > new Date();
}

/**
 * Tells those who may take the payment (owners, the location's managers and staff with the right
 * "sellVouchers") that a client ordered a gift voucher. Call it in the transaction of the order.
 */
export async function alertAboutVoucherOrder(
  tx: Prisma.TransactionClient,
  order: Pick<GiftVoucherOrder, 'id' | 'number' | 'amountGrosze' | 'buyerName'>,
  location: Pick<Location, 'id' | 'organizationId' | 'timezone' | 'currency'>,
): Promise<void> {
  const members = await tx.membership.findMany({
    where: {
      organizationId: location.organizationId,
      status: 'active',
      OR: [{ role: 'owner' }, { locations: { some: { locationId: location.id } } }],
    },
    include: { staffCategory: true },
    orderBy: { userId: 'asc' },
  });
  const { date, time } = instantToLocal(Date.now(), location.timezone);
  const data: NotificationData = {
    locationId: location.id,
    date,
    time,
    customerName: order.buyerName,
    voucherOrder: {
      id: order.id,
      number: order.number,
      amountGrosze: order.amountGrosze,
      currency: location.currency,
    },
  };
  await tx.notification.createMany({
    data: members
      .filter((m) => membershipPermissions(m).sellVouchers)
      .map(({ userId }) => ({
        userId,
        organizationId: location.organizationId,
        type: 'voucher.order_new',
        data,
        dedupeKey: `voucher.order_new:${order.id}:${userId}`,
      })),
    skipDuplicates: true,
  });
}
