import { CanActivate, createParamDecorator, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { forbidden, notFound } from '../common/app-exception';
import type { AppRequest, MembershipContext } from '../common/request-context';
import type { MembershipRole } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { activeMembership } from './membership-access';
import { accessLevel, membershipPermissions, type OwnerGrant, type Section } from './permissions';

// A method overrides the entire controller policy, including any alternative grant.
const RequireMembership = Reflector.createDecorator<{
  roles: MembershipRole[];
  section?: Section | OwnerGrant | 'frontDesk';
}>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Restricts a route to some roles. Without it, any active member may call the route. */
export const RequireRoles = (...roles: MembershipRole[]): MethodDecorator & ClassDecorator =>
  RequireMembership({ roles });

/**
 * Owners and managers, or a "Specjalista Pro" with this section switched on (owner's decision
 * 28.11.2026). Everyone else gets 403.
 */
export const RequireSection = (section: Section): MethodDecorator & ClassDecorator =>
  RequireMembership({ roles: ['owner', 'manager'], section });

/** Owners and managers, or a staff member the owner gave this right. Everyone else gets 403. */
export const RequireGrant = (grant: OwnerGrant): MethodDecorator & ClassDecorator =>
  RequireMembership({ roles: ['owner', 'manager'], section: grant });

/** Owners, managers and reception ("frontDesk"): the client list. */
export const RequireFrontDesk = (): MethodDecorator & ClassDecorator =>
  RequireMembership({ roles: ['owner', 'manager'], section: 'frontDesk' });

/** The caller's membership in the organization from the :orgId route parameter. */
export const CurrentMembership = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): MembershipContext => {
    const membership = ctx.switchToHttp().getRequest<AppRequest>().membership;
    if (!membership) {
      throw new Error('CurrentMembership used without MembershipGuard');
    }
    return membership;
  },
);

/**
 * Tenant isolation for every route under /organizations/:orgId.
 * Not a member (or a malformed id) → 404, so other organizations' ids cannot be probed.
 * Member with an insufficient role → 403.
 */
@Injectable()
export class MembershipGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AppRequest>();
    const orgId = request.params.orgId;
    if (!request.auth || typeof orgId !== 'string' || !UUID.test(orgId)) {
      throw notFound('Organization');
    }

    const membership = await this.prisma.membership.findFirst({
      where: { userId: request.auth.userId, ...activeMembership({ organizationId: orgId }) },
      include: { locations: { select: { locationId: true } }, staffCategory: true },
    });
    if (!membership) {
      throw notFound('Organization');
    }

    const policy = this.reflector.getAllAndOverride(RequireMembership, [
      context.getHandler(),
      context.getClass(),
    ]);
    const permissions = membershipPermissions(membership);
    if (
      policy &&
      !policy.roles.includes(membership.role) &&
      !(policy.section && permissions[policy.section])
    ) {
      throw forbidden();
    }

    request.membership = {
      membershipId: membership.id,
      organizationId: orgId,
      role: membership.role,
      locationIds: membership.role === 'owner' ? [] : membership.locations.map((l) => l.locationId),
      access: accessLevel(membership.role, membership.staffAccess),
      permissions,
    };
    return true;
  }
}
