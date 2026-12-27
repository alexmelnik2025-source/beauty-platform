import type { NotificationData } from '../common/system.responses';
import type { Location, Prisma, ShopOrder } from '../generated/prisma/client';
import { membershipPermissions } from '../organizations/permissions';
import { instantToLocal } from '../scheduling/time';
import { alertSwitches } from './staff-alerts.service';

/** False once the order is cancelled: a late or repeated «new order» push would hide that. */
export async function newOrderStillOpen(db: Prisma.TransactionClient, data: unknown) {
  const { order } = data as NotificationData;
  const row = await db.shopOrder.findUnique({
    where: { id: order!.id },
    select: { status: true },
  });
  return !!row && row.status !== 'cancelled';
}

/**
 * Tells the salon about one of its shop orders: a new one, or one the client cancelled (not one
 * the salon cancelled or nobody collected). A part of a Market order is an order of its own here,
 * and nothing leads to the other parts. Told are those who may open the orders of this location
 * («Mój sklep»: owners, its managers, a Specjalista Pro with the shop).
 *
 * Call it in the transaction of the change: a feed row exists exactly when the change does, and
 * the push service sends it later, so a push that fails cannot touch the order.
 */
export async function alertAboutOrder(
  tx: Prisma.TransactionClient,
  type: 'shop.order_new' | 'shop.order_cancelled',
  order: Pick<ShopOrder, 'id' | 'pickupAt'> & { number: string },
  location: Pick<Location, 'id' | 'organizationId' | 'timezone'>,
): Promise<void> {
  const { id: locationId, organizationId, timezone } = location;
  const settings = await tx.staffAlertSettings.findUnique({ where: { locationId } });
  if (!alertSwitches(settings).shopOrders) return;
  const members = await tx.membership.findMany({
    where: {
      organizationId,
      status: 'active',
      OR: [{ role: 'owner' }, { locations: { some: { locationId } } }],
    },
    include: { staffCategory: true },
    orderBy: { userId: 'asc' },
  });
  const local = (at: Date) => {
    const { date, time } = instantToLocal(at.getTime(), timezone);
    return { date, time };
  };
  const data: NotificationData = {
    locationId,
    ...local(new Date()),
    order: {
      id: order.id,
      number: order.number,
      pickup: order.pickupAt ? local(order.pickupAt) : null,
    },
  };
  await tx.notification.createMany({
    data: members
      .filter((m) => membershipPermissions(m).manageShop)
      .map(({ userId }) => ({
        userId,
        organizationId,
        type,
        data,
        dedupeKey: `${type}:${order.id}:${userId}`,
      })),
    skipDuplicates: true,
  });
}
