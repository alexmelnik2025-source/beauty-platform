import { sections, type DailySettings } from './daily-report.schemas';
import type { NotificationData } from '../common/system.responses';
import type { DailyReportSettings, Prisma } from '../generated/prisma/client';
import { activeMembership } from '../organizations/membership-access';
import { mayViewEarnings, membershipPermissions } from '../organizations/permissions';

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
  if (row.type === 'summary.daily') {
    if (!locationId) return false;
    const recipients = await dailyMembers(db, row.organizationId, locationId, {
      userId: row.userId,
      subscribed: true,
    });
    return recipients.length > 0;
  }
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
    case 'review.new':
    case 'review.private':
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
      return here && mayViewEarnings(member.role, membershipPermissions(member));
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

export function dailySettings(row: DailyReportSettings | null, owner: boolean): DailySettings {
  return {
    version: row?.version ?? 0,
    granted: owner || !!row?.granted,
    enabled: row?.enabled ?? false,
    email: row?.email ?? false,
    sendTime: row?.sendTime ?? null,
    sections: sections.filter((section) => !row || row.sections.includes(section)),
  };
}

/** Re-evaluate the owner's grant, team membership and report rights even after enqueue. */
export async function dailyMembers(
  db: Prisma.TransactionClient,
  organizationId: string,
  locationId: string,
  filter: { id?: string; userId?: string; subscribed?: boolean },
) {
  const members = await db.membership.findMany({
    where: {
      ...alertMembership(organizationId, locationId),
      id: filter.id,
      userId: filter.userId,
      ...(filter.subscribed ? { dailyReports: { some: { locationId, enabled: true } } } : {}),
    },
    include: {
      staffCategory: true,
      dailyReports: { where: { locationId } },
      user: {
        select: {
          email: true,
          locale: true,
          staffMembers: {
            where: { locationId },
            select: { active: true },
          },
        },
      },
    },
  });
  return members
    .map((member) => {
      const settings = dailySettings(member.dailyReports[0] ?? null, member.role === 'owner');
      const eligible =
        membershipPermissions(member).viewReports &&
        (member.role !== 'staff' || !member.user.staffMembers.some((s) => !s.active));
      return { member, settings, eligible };
    })
    .filter(({ settings, eligible }) => !filter.subscribed || (eligible && settings.granted));
}
