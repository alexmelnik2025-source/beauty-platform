import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { worksWithAllVisits } from '../organizations/permissions';

/** Match CustomersService.visibleTo before a new visit can make a card visible. */
export function visibleCustomers(m: MembershipContext, userId: string): Prisma.CustomerWhereInput {
  if (m.role === 'owner') return { organizationId: m.organizationId };
  return {
    organizationId: m.organizationId,
    appointments: {
      some: {
        locationId: { in: m.locationIds },
        staff: worksWithAllVisits(m.permissions) ? undefined : { userId },
      },
    },
  };
}
