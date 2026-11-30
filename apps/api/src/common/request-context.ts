import type { Request } from 'express';
import type { MembershipRole } from '../generated/prisma/client';
import type { AccessLevel, Permissions } from '../organizations/permissions';

export interface AuthContext {
  userId: string;
  sessionId: string;
}

export interface MembershipContext {
  membershipId: string;
  organizationId: string;
  role: MembershipRole;
  /** Locations a manager or staff member is limited to. Empty for owners (they see all). */
  locationIds: string[];
  /** Właściciel / Menedżer / Recepcja / Specjalista Pro / Specjalista. */
  access: AccessLevel;
  /** Effective permissions; all true for owners and managers. */
  permissions: Permissions;
}

/** Request after the auth guard (and, for organization routes, the membership guard). */
export type AppRequest = Request & {
  auth?: AuthContext;
  membership?: MembershipContext;
  /** A signed-in client of "My visits" (set by the ClientGuard); salon accounts use `auth`. */
  client?: { personId: string; sessionId: string; email: string };
};
