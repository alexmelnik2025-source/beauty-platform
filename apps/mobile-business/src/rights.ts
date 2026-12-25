import type { Dictionary } from './i18n';
import { ApiError, type MemberList, type PermissionCatalog, type StaffCategoryList } from './api';

/**
 * Tasks 330–331: "Uprawnienia" in the business app (owner) — what specialists with an account may
 * do. Effective value = the person's exception ?? their category's value ?? the default. No React
 * Native here, so it is tested in Vitest (test/rights.test.ts). The server checks everything again.
 */

export type PermissionKey = PermissionCatalog['permissions'][number]['key'];
export type PermissionMap = Partial<Record<PermissionKey, boolean>>;
type Member = MemberList[number];
type Category = StaffCategoryList[number];

/** A category being written: its name and every permission ticked or not. */
export interface CategoryForm {
  name: string;
  permissions: Record<PermissionKey, boolean>;
}

/** A new category starts from the defaults; an existing one from its values (defaults for the rest). */
export function categoryForm(
  category: Category | null,
  catalog: PermissionCatalog['permissions'],
): CategoryForm {
  const permissions = {} as Record<PermissionKey, boolean>;
  for (const p of catalog) {
    permissions[p.key] = (category?.permissions as PermissionMap | undefined)?.[p.key] ?? p.default;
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

export function exceptionOf(overrides: PermissionMap, key: PermissionKey): Exception {
  const value = overrides[key];
  return value === undefined ? 'category' : value ? 'yes' : 'no';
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
  saved: PermissionMap,
  catalog: PermissionCatalog['permissions'],
  changes?: Partial<Record<PermissionKey, Exception>>,
): PermissionMap {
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
    result[p.key] =
      overrides[p.key] ??
      (category?.permissions as PermissionMap | undefined)?.[p.key] ??
      p.default;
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

/** Specialists with an account in this salon, by name (owners and managers may do everything). */
export function specialistsWithAccess(members: MemberList, locationId: string): MemberList {
  return members
    .filter(
      (m) =>
        m.role === 'staff' &&
        (m.access == null || m.access === 'specialist' || m.access === 'specialist_pro') &&
        m.status === 'active' &&
        m.locationIds.includes(locationId),
    )
    .sort((a, b) => a.user.name.localeCompare(b.user.name));
}

export const samePermissions = (a: PermissionMap, b: PermissionMap) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<PermissionKey>;
  return [...keys].every((k) => a[k] === b[k]);
};

/** Nothing to send when the category and the exceptions are what the server has. */
export function memberUnchanged(
  member: Member,
  categoryId: string | null,
  overrides: PermissionMap,
): boolean {
  return member.staffCategoryId === categoryId && samePermissions(member.overrides, overrides);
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
