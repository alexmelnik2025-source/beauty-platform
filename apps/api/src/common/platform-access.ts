import type { PlatformChannel, Prisma } from '../generated/prisma/client';

export function channelOpen(channel: PlatformChannel) {
  return { platformAccess: { none: { channel, stopped: true } } };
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
