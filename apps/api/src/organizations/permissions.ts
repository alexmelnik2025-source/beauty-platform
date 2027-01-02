import { z } from 'zod';
import type { MembershipRole, StaffAccess } from '../generated/prisma/client';

/**
 * What a staff member (role "staff") may do beyond the basics. The basics are
 * always allowed: their own appointments with the client's name, the service,
 * date, time and status, and their own schedule (read only). By default they also
 * see the colleagues' columns of the calendar, view only.
 *
 * Effective value = personal override ?? category value ?? default.
 * Owners and managers have every permission; the checks happen on the server
 * (data a staff member may not see is left out of the response).
 */
export const PERMISSIONS = {
  createOwnAppointments: true,
  changeOwnAppointments: true,
  bookOutsideHours: false,
  blockOwnTime: false,
  viewClientContacts: false,
  viewClientHistory: false,
  viewClientNotes: false,
  editClientNotes: false,
  /** Owner 26.12.2026: specialists see each other's calendar. Only the calendar: see worksWithAllVisits. */
  viewAllAppointments: true,
  manageAllAppointments: false,
  viewOwnEarnings: false,
} as const satisfies Record<string, boolean>;

export type Permission = keyof typeof PERMISSIONS;

/**
 * Access levels (owner's decision 28.11.2026). Owners and managers are roles; a staff member
 * has one of three levels:
 * - "specialist": their own bookings and clients and a look at the colleagues' calendar, with
 *   the permissions above;
 * - "specialist_pro": the same plus the sections the owner or a manager switched on (SECTIONS);
 * - "reception": every specialist's calendar and bookings, clients (contacts, history), handing
 *   products over at a visit — no settings, reports, earnings, team or shop management.
 */
export const STAFF_ACCESS = [
  'specialist',
  'specialist_pro',
  'reception',
] as const satisfies readonly StaffAccess[];

/** The level shown in "Zespół": the role for owners and managers, else the staff level. */
export type AccessLevel = 'owner' | 'manager' | StaffAccess;

export function accessLevel(role: MembershipRole, staffAccess: StaffAccess): AccessLevel {
  return role === 'staff' ? staffAccess : role;
}

/**
 * Sections a "Specjalista Pro" may get, switched on one by one (off by default). Each one opens
 * the section in the menu and the server's routes behind it.
 */
export const SECTIONS = {
  /** "Sklep": products, stock, deliveries, the online shop's catalog (not its integrations). */
  manageShop: false,
  /** "Usługi": services, their categories, prices and durations per specialist. */
  manageServices: false,
  /** "Zespół": specialists' profiles, working hours, special days and time off. */
  manageTeam: false,
  /** "Raporty": the whole salon's reports and exports (read only). */
  viewReports: false,
  /** "Ustawienia" with the salon's own rules: promotions, loyalty, cancellation guard. */
  manageSettings: false,
} as const satisfies Record<string, boolean>;

export type Section = keyof typeof SECTIONS;

/**
 * Derived from the level, never set by hand: "frontDesk" = owner, manager or reception — the
 * client list (add and edit clients) and visit prices for taking payment.
 */
export const DERIVED = { frontDesk: false } as const satisfies Record<string, boolean>;
export type Derived = keyof typeof DERIVED;

/**
 * Personal rights only the owner gives, to a staff member of any level (off by default):
 * "sellVouchers" (owner 27.12.2026) — sell gift vouchers at the till, see the ones ordered in the
 * client app that wait for payment, and take that payment.
 */
export const OWNER_GRANTS = { sellVouchers: false } as const satisfies Record<string, boolean>;
export type OwnerGrant = keyof typeof OWNER_GRANTS;

export type AnyPermission = Permission | Section | Derived | OwnerGrant;
export type Permissions = Record<AnyPermission, boolean>;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];
export const SECTION_KEYS = Object.keys(SECTIONS) as Section[];
export const OWNER_GRANT_KEYS = Object.keys(OWNER_GRANTS) as OwnerGrant[];
/** What a person's own exceptions may hold. */
type OverrideKey = Permission | Section | OwnerGrant;
const OVERRIDE_KEYS: readonly OverrideKey[] = [
  ...PERMISSION_KEYS,
  ...SECTION_KEYS,
  ...OWNER_GRANT_KEYS,
];
export const ALL_PERMISSION_KEYS = [
  ...PERMISSION_KEYS,
  ...SECTION_KEYS,
  ...(Object.keys(DERIVED) as Derived[]),
  ...OWNER_GRANT_KEYS,
] as AnyPermission[];

/** What reception may do (fixed: categories and personal exceptions do not apply). */
const RECEPTION: Record<Permission, boolean> = {
  createOwnAppointments: true,
  changeOwnAppointments: true,
  bookOutsideHours: true,
  blockOwnTime: true,
  viewClientContacts: true,
  viewClientHistory: true,
  viewClientNotes: true,
  editClientNotes: true,
  viewAllAppointments: true,
  manageAllAppointments: true,
  viewOwnEarnings: false,
};

const boolMap = <K extends string>(keys: readonly K[]) =>
  z
    .object(
      Object.fromEntries(keys.map((key) => [key, z.boolean().optional()])) as Record<
        K,
        z.ZodOptional<z.ZodBoolean>
      >,
    )
    .strict();

/** { permission: boolean } with only known keys; used for categories. */
export const permissionMapSchema = boolMap(PERMISSION_KEYS);

/** Personal exceptions: the permissions above, "Specjalista Pro" sections and the owner's grants. */
export const overrideMapSchema = boolMap<OverrideKey>(OVERRIDE_KEYS);

export type PermissionMap = Partial<Record<OverrideKey, boolean>>;

/** Reads a stored JSON map defensively: unknown keys and non-booleans are ignored. */
export function readPermissionMap(
  value: unknown,
  keys: readonly OverrideKey[] = OVERRIDE_KEYS,
): PermissionMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const map: PermissionMap = {};
  for (const key of keys) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === 'boolean') map[key] = v;
  }
  return map;
}

export function effectivePermissions(
  role: MembershipRole,
  staffAccess: StaffAccess,
  category: PermissionMap | null,
  overrides: PermissionMap,
): Permissions {
  const result = {} as Permissions;
  if (role !== 'staff') {
    for (const key of ALL_PERMISSION_KEYS) result[key] = true;
    return result;
  }
  for (const key of PERMISSION_KEYS) {
    result[key] =
      staffAccess === 'reception'
        ? RECEPTION[key]
        : (overrides[key] ?? category?.[key] ?? PERMISSIONS[key]);
  }
  for (const key of SECTION_KEYS) {
    result[key] = staffAccess === 'specialist_pro' ? (overrides[key] ?? SECTIONS[key]) : false;
  }
  for (const key of OWNER_GRANT_KEYS) result[key] = overrides[key] ?? OWNER_GRANTS[key];
  result.frontDesk = staffAccess === 'reception';
  return result;
}

/**
 * "viewAllAppointments" opens the calendar only: who comes to whom, when and for what. What lies
 * behind the colleagues' visits (client cards, reviews, orders, contacts, money, notes) needs the
 * right to work with those visits as well.
 */
export function worksWithAllVisits(
  permissions: Pick<Permissions, 'viewAllAppointments' | 'manageAllAppointments'>,
): boolean {
  return permissions.viewAllAppointments && permissions.manageAllAppointments;
}

/** Personal statements and analysis follow the same access as the period report. */
export function mayViewEarnings(role: MembershipRole, permissions: Permissions): boolean {
  return role !== 'staff' || permissions.viewReports || permissions.viewOwnEarnings;
}

/** Effective permissions of a loaded membership row. */
export function membershipPermissions(membership: {
  role: MembershipRole;
  staffAccess: StaffAccess;
  permissionOverrides: unknown;
  staffCategory: { permissions: unknown } | null;
}): Permissions {
  return effectivePermissions(
    membership.role,
    membership.staffAccess,
    membership.staffCategory
      ? readPermissionMap(membership.staffCategory.permissions, PERMISSION_KEYS)
      : null,
    readPermissionMap(membership.permissionOverrides),
  );
}
