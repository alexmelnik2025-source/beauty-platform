import { expect, it } from 'vitest';
import type { MemberList, PermissionCatalog, StaffCategoryList } from '../src/api';
import { mayManageGuard } from '../src/guard';
import {
  draftRights,
  effective,
  isCustom,
  memberRights,
  specialistsWithAccess,
} from '../src/rights';

const catalog = {
  permissions: [
    { key: 'viewAllAppointments', default: true },
    { key: 'manageAllAppointments', default: false },
  ],
  sections: ['manageSettings'],
} as PermissionCatalog;

const staff = {
  role: 'staff',
  status: 'active',
  access: 'specialist_pro',
  locationIds: ['salon'],
  user: { name: 'Anna' },
  staffCategoryId: null,
  overrides: {},
} as MemberList[number];

it('rejects a staff level sent in place of a role even with a settings grant', () => {
  const unknown = { ...staff, role: 'reception' } as unknown as MemberList[number];
  expect(specialistsWithAccess([unknown], 'salon')).toEqual([]);
  expect(mayManageGuard(unknown.role, true)).toBe(false);
});

it('distinguishes an empty catalog from default read-only access to colleagues’ visits', () => {
  expect(effective([], null, { manageAllAppointments: true })).toEqual({});
  expect(effective(catalog.permissions, null, {})).toEqual({
    viewAllAppointments: true,
    manageAllAppointments: false,
  });
});

it('uses refreshed denials even while an unrelated exception is being edited', () => {
  const category = { permissions: { manageAllAppointments: true } } as StaffCategoryList[number];
  const draft = { exceptions: { viewAllAppointments: 'yes' } } as const;
  const check = (granted: boolean) => {
    const { overrides } = draftRights(
      {
        ...staff,
        overrides: { manageSettings: granted, manageAllAppointments: granted },
      },
      catalog,
      draft,
    );
    return {
      guard: mayManageGuard(staff.role, overrides.manageSettings),
      edit: effective(catalog.permissions, category, overrides).manageAllAppointments,
      view: overrides.viewAllAppointments,
    };
  };
  expect(check(true)).toEqual({ guard: true, edit: true, view: true });
  expect(check(false)).toEqual({ guard: false, edit: false, view: true });
});

it.each([null, { viewAllAppointments: null }])(
  'keeps the custom level indicator consistent with denied calendar access for %j',
  (overrides) => {
    const rights = memberRights({ ...staff, overrides } as unknown as MemberList[number]);
    expect(effective(catalog.permissions, null, rights.overrides).viewAllAppointments).toBe(false);
    expect(isCustom(rights, catalog)).toBe(true);
  },
);
