import type { NotificationData } from '../common/system.responses';
import type { Prisma, VisitReview } from '../generated/prisma/client';
import { instantToLocal } from '../scheduling/time';
import { alertMembership } from './alert-membership';
import { alertSwitches } from './staff-alerts.service';

/** Written with the review. Neither the feed nor the lock screen needs the client's details. */
export async function alertAboutReview(tx: Prisma.TransactionClient, review: VisitReview) {
  const { locationId } = review;
  const { organizationId, timezone, staffAlertSettings } = await tx.location.findUniqueOrThrow({
    where: { id: locationId },
    select: { organizationId: true, timezone: true, staffAlertSettings: true },
  });
  if (!alertSwitches(staffAlertSettings).newReviews) return;
  const members = await tx.membership.findMany({
    where: { ...alertMembership(organizationId, locationId), role: { in: ['owner', 'manager'] } },
    select: { userId: true },
  });
  const { date, time } = instantToLocal(review.createdAt.getTime(), timezone);
  const data: NotificationData = { locationId, date, time };
  await tx.notification.createMany({
    data: members.map(({ userId }) => ({
      userId,
      organizationId,
      type: review.private ? 'review.private' : 'review.new',
      data,
      dedupeKey: `review:${review.id}:${userId}`,
    })),
    skipDuplicates: true,
  });
}
