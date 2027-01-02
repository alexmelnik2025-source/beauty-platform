import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Prisma } from '../generated/prisma/client';

export const staffAlreadyLinked = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'STAFF_ALREADY_LINKED',
    'The profile or account is already linked or reserved',
  );

/** Serialize invitations and self-linking on the same profile, even before an invitation exists. */
export async function lockStaffProfile(
  tx: Prisma.TransactionClient,
  staffId: string,
  locationIds: string[],
) {
  const [profile] = await tx.$queryRaw<{ userId: string | null }[]>`
    SELECT user_id AS "userId" FROM staff_member
    WHERE id = ${staffId}::uuid AND location_id = ANY(${locationIds}::uuid[])
    FOR UPDATE`;
  return profile;
}
