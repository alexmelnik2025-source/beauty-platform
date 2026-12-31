import type { Dictionary } from './i18n';
import { ApiError, type MemberList, type PermissionCatalog, type StaffCategoryList } from './api';

/**
 * Tasks 330–331: "Uprawnienia" in the business app (owner) — what specialists with an account may
 * do. Effective value = the person's exception ?? their category's value ?? the default. No React
 * Native here, so it is tested in Vitest (test/rights.test.ts). The server checks everything again.
 */

export type PermissionKey = PermissionCatalog['permissions'][number]['key'];
export type SectionKey = PermissionCatalog['sections'][number];
export type PermissionMap = Partial<Record<PermissionKey, boolean>>;
/** The three levels the server knows for a staff member (apps/api, organizations/permissions.ts). */
export const STAFF_LEVELS = ['specialist', 'specialist_pro', 'reception'] as const;
export type StaffLevel = (typeof STAFF_LEVELS)[number];
/** What one save sets for a person: their level, category and personal exceptions. */
export interface MemberRights {
  access: StaffLevel;
  categoryId: string | null;
  overrides: Member['overrides'];
}
/** Only explicit choices are kept, so they can be shown over the latest saved rights. */
export interface MemberDraft {
  /** A level was picked: start from it alone, without the saved category and exceptions. */
  level?: StaffLevel;
  categoryId?: string | null;
  exceptions?: Partial<Record<PermissionKey | SectionKey | OwnerGrant, Exception>>;
}
type Member = MemberList[number];
type Category = StaffCategoryList[number];

/** A category being written: its name and every permission ticked or not. */
export interface CategoryForm {
  name: string;
  permissions: Record<PermissionKey, boolean>;
}

// Only an absent key inherits. A missing map or malformed value is not a grant.
function permissionValue(map: PermissionMap, key: PermissionKey, fallback: boolean): boolean {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
  return (map[key] === undefined ? fallback : map[key]) === true;
}

function categoryValue(category: Category | null, key: PermissionKey, fallback: boolean) {
  return category === null
    ? fallback === true
    : permissionValue(category.permissions as PermissionMap, key, fallback);
}

/** A new category starts from the defaults; an existing one from its values (defaults for the rest). */
export function categoryForm(
  category: Category | null,
  catalog: PermissionCatalog['permissions'],
): CategoryForm {
  const permissions = {} as Record<PermissionKey, boolean>;
  for (const p of catalog) {
    permissions[p.key] = categoryValue(category, p.key, p.default);
  }
  return { name: category?.name ?? '', permissions };
}

/** What POST/PATCH …/staff-categories takes, including the 1–60 character name. */
export function categoryBody(
  form: CategoryForm,
): { ok: true; name: string; permissions: PermissionMap } | { ok: false } {
  const name = form.name.trim();
  if (!name || name.length > 60) return { ok: false };
  return { ok: true, name, permissions: { ...form.permissions } };
}

/** One exception: as in the category (no key), yes or no. */
export type Exception = 'category' | 'yes' | 'no';

export function exceptionOf(
  overrides: Member['overrides'],
  key: PermissionKey | SectionKey | OwnerGrant,
): Exception {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return 'no';
  const value = overrides[key];
  return value === undefined ? 'category' : value === true ? 'yes' : 'no';
}

export function withException(
  overrides: PermissionMap,
  key: PermissionKey,
  exception: Exception,
): PermissionMap {
  const next = { ...overrides };
  if (exception === 'category') delete next[key];
  else next[key] = exception === 'yes';
  return next;
}

/** Apply the editor's changes once, retaining stored exceptions outside the current catalog. */
export function applyExceptionDraft(
  saved: Member['overrides'],
  catalog: { key: PermissionKey | SectionKey | OwnerGrant; default?: boolean }[],
  changes?: MemberDraft['exceptions'],
): Member['overrides'] {
  if (!changes) return saved;
  const overrides = { ...saved };
  for (const { key } of catalog) {
    const value = changes[key];
    if (value === 'category') delete overrides[key];
    else if (value !== undefined) overrides[key] = value === 'yes';
  }
  return overrides;
}

/**
 * What the person may do with the chosen category and exceptions (shown next to each row before
 * saving): exception ?? category ?? default.
 */
export function effective(
  catalog: PermissionCatalog['permissions'],
  category: Category | null,
  overrides: PermissionMap,
): Record<PermissionKey, boolean> {
  const result = {} as Record<PermissionKey, boolean>;
  for (const p of catalog) {
    result[p.key] = permissionValue(overrides, p.key, categoryValue(category, p.key, p.default));
  }
  return result;
}

export function overrideLabel(key: string, t: Dictionary): string | undefined {
  const labels: Record<string, string> = {
    ...t.rights.names,
    manageSettings: t.navigation.settings,
    manageShop: t.businessMenu.shop,
    manageTeam: t.team.open,
    manageServices: t.services.open,
    viewReports: t.reports.open,
  };
  return labels[key];
}

/** Memberships from before the levels are ordinary specialists. */
export function levelOf(member: Pick<Member, 'access'>): StaffLevel {
  return STAFF_LEVELS.find((level) => level === member.access) ?? 'specialist';
}

export function memberRights(member: Member): MemberRights {
  return {
    access: levelOf(member),
    categoryId: member.staffCategoryId ?? null,
    overrides: member.overrides,
  };
}

/** Rights the owner gives apart from the levels; they stay when another level is picked. */
export const OWNER_GRANTS = ['sellVouchers'] as const;
export type OwnerGrant = (typeof OWNER_GRANTS)[number];

function keptGrants(overrides: Member['overrides']): Member['overrides'] {
  const kept: Member['overrides'] = {};
  if (!overrides) return kept;
  for (const key of OWNER_GRANTS) if (overrides[key] !== undefined) kept[key] = overrides[key];
  return kept;
}

/** The person's rights with the choices that are not saved yet. */
export function draftRights(
  member: Member,
  catalog: PermissionCatalog,
  draft: MemberDraft | null,
): MemberRights {
  const saved = memberRights(member);
  const base = draft?.level
    ? { access: draft.level, categoryId: null, overrides: keptGrants(saved.overrides) }
    : saved;
  return {
    access: base.access,
    categoryId: draft?.categoryId === undefined ? base.categoryId : draft.categoryId,
    overrides: applyExceptionDraft(
      base.overrides,
      [
        ...catalog.permissions,
        ...[...(catalog.sections ?? []), ...OWNER_GRANTS].map((key) => ({ key })),
      ],
      draft?.exceptions,
    ),
  };
}

/**
 * The person may do something else than their level alone gives (a category, or an exception that
 * changes a default), so no level may be shown as theirs. The opened sections are what
 * "Specjalista Pro" is; the server ignores categories and exceptions at the reception.
 */
export function isCustom(
  rights: MemberRights,
  catalog: Pick<PermissionCatalog, 'permissions'>,
): boolean {
  if (rights.access === 'reception') return false;
  return (
    rights.categoryId !== null ||
    catalog.permissions.some(
      ({ key, default: value }) => permissionValue(rights.overrides, key, value) !== value,
    )
  );
}

/** Picking a level gives exactly that level; picking the saved one drops the unsaved choices. */
export function pickLevel(
  member: Member,
  catalog: PermissionCatalog,
  level: StaffLevel,
): MemberDraft | null {
  const saved = memberRights(member);
  return saved.access === level && !isCustom(saved, catalog) ? null : { level };
}

/** Staff with an account in this salon, by name (owners and managers may do everything). */
export function specialistsWithAccess(members: MemberList, locationId: string): MemberList {
  if (!Array.isArray(members)) return [];
  return members
    .filter(
      (m) =>
        m?.role === 'staff' &&
        (m.access == null || STAFF_LEVELS.some((level) => level === m.access)) &&
        m.status === 'active' &&
        Array.isArray(m.locationIds) &&
        m.locationIds.includes(locationId) &&
        typeof m.user?.name === 'string',
    )
    .sort((a, b) => a.user.name.localeCompare(b.user.name));
}

export const samePermissions = (a: Member['overrides'], b: Member['overrides']) => {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<PermissionKey>;
  return [...keys].every((k) => a[k] === b[k]);
};

/** Nothing to send when the level, the category and the exceptions are what the server has. */
export function memberUnchanged(
  member: Member,
  categoryId: string | null,
  overrides: Member['overrides'],
  access: StaffLevel = levelOf(member),
): boolean {
  return (
    levelOf(member) === access &&
    member.staffCategoryId === categoryId &&
    samePermissions(member.overrides, overrides)
  );
}

/** Someone else saved it meanwhile (the version did not match). */
export function changedMeanwhile(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'VERSION_CONFLICT';
}

export function categoryMatches(
  category: Category,
  name: string,
  permissions: PermissionMap,
  catalog: PermissionCatalog['permissions'],
) {
  return (
    category.name === name &&
    samePermissions(categoryForm(category, catalog).permissions, permissions)
  );
}
