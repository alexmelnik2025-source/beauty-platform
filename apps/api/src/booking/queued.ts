import type { PrismaService } from '../prisma/prisma.service';

/**
 * The visits without a message of this kind in the email queue yet. The background rounds look at
 * the same few days again and again: one question here instead of several about every visit whose
 * message was queued long ago. `keepSkipped` leaves in the visits whose message was skipped.
 */
export async function notQueuedYet(
  db: Pick<PrismaService, 'notificationOutbox'>,
  type: string,
  visitIds: string[],
  { keepSkipped = false } = {},
): Promise<string[]> {
  if (visitIds.length === 0) return [];
  const queued = await db.notificationOutbox.findMany({
    where: {
      dedupeKey: { in: visitIds.map((id) => `${type}:${id}`) },
      ...(keepSkipped ? { status: { not: 'skipped' } } : {}),
    },
    select: { dedupeKey: true },
  });
  const known = new Set(queued.map((row) => row.dedupeKey));
  return visitIds.filter((id) => !known.has(`${type}:${id}`));
}
