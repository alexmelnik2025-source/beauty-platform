import type { Prisma } from '../generated/prisma/client';

/** Same location scope as LocationAccessService.readable, including for queued mail. */
export function alertMembership(
  organizationId: string,
  locationId: string,
): Prisma.MembershipWhereInput {
  return {
    organizationId,
    status: 'active',
    OR: [{ role: 'owner' }, { locations: { some: { locationId } } }],
  };
}
