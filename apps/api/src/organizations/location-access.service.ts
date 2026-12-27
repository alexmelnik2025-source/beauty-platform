import { Injectable } from '@nestjs/common';
import { forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Location } from '../generated/prisma/client';
import type { OwnerGrant, Section } from './permissions';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The single place that decides whether a member may see or change a location.
 * Owners: every location of their organization. Managers and staff: only assigned ones.
 * Outside that → 404 (the location "does not exist" for them).
 */
@Injectable()
export class LocationAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async readable(membership: MembershipContext, locationId: string): Promise<Location> {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId: membership.organizationId },
    });
    if (!location) {
      throw notFound('Location');
    }
    if (membership.role !== 'owner' && !membership.locationIds.includes(location.id)) {
      throw notFound('Location');
    }
    return location;
  }

  /**
   * Owners and the location's managers may change its settings, services, staff and schedules.
   * A "Specjalista Pro" may too, in the one `section` the call belongs to, when it is switched on;
   * so may a staff member with the owner's grant the call needs.
   */
  async writable(
    membership: MembershipContext,
    locationId: string,
    section?: Section | OwnerGrant,
  ): Promise<Location> {
    const location = await this.readable(membership, locationId);
    if (membership.role === 'staff' && !(section && membership.permissions[section])) {
      throw forbidden();
    }
    return location;
  }
}
