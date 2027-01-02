import { type PlatformChannel, Prisma } from '../generated/prisma/client';

export function channelOpen(channel: PlatformChannel) {
  return { platformAccess: { none: { channel, stopped: true } } };
}

/** The same rule for raw SQL, where `location` is the query's own name of the table. */
export function openSql(channel: PlatformChannel, location = 'l') {
  return Prisma.sql`NOT EXISTS (SELECT 1 FROM platform_access pa WHERE pa.stopped
    AND pa.location_id = ${Prisma.raw(location)}.id AND pa.channel = ${channel}::platform_channel)`;
}

export const bookingStops = {
  where: { channel: 'booking', stopped: true },
  select: { channel: true },
} as const;

export function bookable(location: { onlineBookingEnabled: boolean; platformAccess: unknown[] }) {
  return location.onlineBookingEnabled && !location.platformAccess.length;
}

// Share the location lock with other purchases/bookings, but not a platform decision.
// Read the current policy in the next statement, after any waiting writer commits.
export async function lockPublication(tx: Prisma.TransactionClient, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM location WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR SHARE`;
}

export async function publicationAllowed(
  tx: Prisma.TransactionClient,
  locationId: string,
  channel: PlatformChannel,
) {
  await lockPublication(tx, [locationId]);
  const current = await tx.platformAccess.findUnique({
    where: { locationId_channel: { locationId, channel } },
  });
  return !current?.stopped;
}
