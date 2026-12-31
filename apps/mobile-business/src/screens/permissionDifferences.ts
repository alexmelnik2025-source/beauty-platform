import type { MemberList, PermissionCatalog, StaffCategoryList } from '../api';

export function permissionDifferences(
  catalog: PermissionCatalog['permissions'],
  category: StaffCategoryList[number] | null,
  overrides: MemberList[number]['overrides'],
) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return [];
  const inherited = new Map<string, boolean>();
  for (const permission of catalog) {
    if (typeof permission?.default === 'boolean') inherited.set(permission.key, permission.default);
  }
  // The category can include permissions missing from a partial catalog.
  for (const [key, value] of Object.entries(category?.permissions ?? {})) {
    if (typeof value === 'boolean') inherited.set(key, value);
  }
  return Object.entries(overrides).filter(
    ([key, value]) => typeof value === 'boolean' && value !== (inherited.get(key) ?? false),
  );
}
