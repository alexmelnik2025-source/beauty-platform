import { Prisma } from '../generated/prisma/client';

/**
 * Disabling a linked specialist suspends staff access in that organization, including
 * organization-wide data, unless another branch there still has them switched on. A member without a calendar profile (e.g. reception) is
 * unaffected. Keep the membership and its grants intact for reactivation.
 *
 * Scope by the known side of the membership so a profile in another organization
 * or belonging to another user can never block this one.
 */
export function activeMembership(scope: { organizationId: string } | { userId: string }) {
  const disabledProfile =
    'organizationId' in scope
      ? {
          user: {
            staffMembers: {
              some: { active: false, location: scope },
              none: { active: true, location: scope },
            },
          },
        }
      : {
          organization: {
            locations: {
              some: { staffMembers: { some: { active: false, ...scope } } },
              none: { staffMembers: { some: { active: true, ...scope } } },
            },
          },
        };

  return {
    ...scope,
    status: 'active',
    NOT: [{ role: 'staff', ...disabledProfile }],
  } satisfies Prisma.MembershipWhereInput;
}

// The feed checks the same rule inside its SQL read/update, before pagination.
export const activeMembershipSql = Prisma.sql`m.status = 'active' AND (
  m.role <> 'staff' OR NOT EXISTS (
    SELECT 1 FROM staff_member disabled
    JOIN location branch ON branch.id = disabled.location_id
    WHERE disabled.user_id = m.user_id AND branch.organization_id = m.organization_id
    GROUP BY disabled.user_id HAVING NOT bool_or(disabled.active)
  )
)`;
