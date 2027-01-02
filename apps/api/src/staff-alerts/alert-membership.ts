import type { NotificationData } from '../common/system.responses';
import type { Prisma } from '../generated/prisma/client';
import { activeMembership } from '../organizations/membership-access';
import { membershipPermissions } from '../organizations/permissions';

/** Same location scope as LocationAccessService.readable, including for queued mail. */
export function alertMembership(
  organizationId: string,
  locationId: string,
): Prisma.MembershipWhereInput {
  return {
    ...activeMembership({ organizationId }),
    OR: [{ role: 'owner' }, { locations: { some: { locationId } } }],
  };
}

/**
 * Whether the person may still be told what a feed row says: a push may go out up to an hour
 * after the row was made. The same rules as when each kind is made — not the feed's own.
 */
export async function mayStillBeTold(
  db: Prisma.TransactionClient,
  row: { userId: string; organizationId: string; type: string; data: unknown },
): Promise<boolean> {
  const { locationId, staffName } = (row.data ?? {}) as Partial<NotificationData>;
  const member = await db.membership.findFirst({
    where: { userId: row.userId, ...activeMembership({ organizationId: row.organizationId }) },
    include: { staffCategory: true, locations: { select: { locationId: true } } },
  });
  if (!member) return false;
  if (member.role === 'owner') return true;
  const here = !locationId || member.locations.some((l) => l.locationId === locationId);
  const manager = here && member.role === 'manager';
  switch (row.type) {
    // The salon's money and its Base connection.
    case 'summary.monthly':
    case 'shop.sync_failed':
      return false;
    case 'shop.low_stock':
    case 'appointment.awaiting_approval':
      return manager;
    // With a name it is the specialist's own day, without one the whole salon's.
    case 'summary.morning':
    case 'visits.unclosed':
      return staffName ? here : manager;
    case 'shop.order_new':
    case 'shop.order_cancelled':
      return here && membershipPermissions(member).manageShop;
    case 'voucher.order_new':
      return here && membershipPermissions(member).sellVouchers;
    case 'statement.monthly':
      return here;
    // Checked in full, with the shift itself, by reminderStillPending.
    case 'settlement.reminder':
      return true;
  }
  // Visits: the location's managers and, as for the e-mails about visits, whoever has a
  // specialist's profile there, whatever locations their own account is assigned to.
  if (manager || !locationId) return true;
  const profile = await db.staffMember.findFirst({
    where: { locationId, userId: row.userId, active: true },
    select: { id: true },
  });
  return profile !== null;
}
