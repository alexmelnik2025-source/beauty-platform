import type { MemberList, PermissionCatalog, StaffCategoryList } from '../api';
import { effective } from '../rights';

export function permissionDifferences(
  catalog: PermissionCatalog['permissions'],
  category: StaffCategoryList[number] | null,
  overrides: MemberList[number]['overrides'],
) {
  const inherited: Record<string, boolean> = effective(catalog, category, {});
  return Object.entries(overrides).filter(
    ([key, value]) => typeof value === 'boolean' && value !== (inherited[key] ?? false),
  );
}
