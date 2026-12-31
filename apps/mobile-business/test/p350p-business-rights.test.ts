import { expect, it } from 'vitest';
import { effectivePermissions } from '../../api/src/organizations/permissions';
import type { MemberList, PermissionCatalog } from '../src/api';
import { draftRights, memberUnchanged, pickLevel, specialistsWithAccess } from '../src/rights';

const staff = {
  role: 'staff',
  status: 'active',
  access: 'specialist_pro',
  locationIds: ['loc'],
  user: { name: 'Anna' },
  staffCategoryId: null,
  overrides: { manageServices: true },
} as MemberList[number];
const catalog: PermissionCatalog = {
  me: {
    role: 'owner',
    access: 'owner',
    permissions: effectivePermissions('owner', 'specialist', null, {}),
  },
  permissions: [],
  sections: ['manageServices', 'manageShop'],
};

it('keeps only the active staff account when a mixed response contains unknown roles with valid levels', () => {
  const members = ['owner', 'manager', 'STAFF', 'admin', '', null, undefined].map(
    (role) => ({ ...staff, role }) as MemberList[number],
  );
  expect(specialistsWithAccess([...members, staff], 'loc')).toEqual([staff]);
});

it('applies a pending level change to the latest owner grant without restoring old sections', () => {
  const draft = pickLevel(staff, catalog, 'reception');
  const refreshed = {
    ...staff,
    staffCategoryId: 'new-category',
    overrides: { manageShop: true, sellVouchers: true },
  };
  expect(draftRights(refreshed, catalog, draft)).toEqual({
    access: 'reception',
    categoryId: null,
    overrides: { sellVouchers: true },
  });
});

it('replays a pending section choice once the catalog arrives and stops requesting an already saved change', () => {
  const draft = { exceptions: { manageShop: 'yes' } } as const;
  expect(draftRights(staff, { ...catalog, sections: [] }, draft).overrides).toEqual({
    manageServices: true,
  });
  const next = draftRights(staff, catalog, draft);
  expect(next.overrides).toEqual({ manageServices: true, manageShop: true });
  expect(memberUnchanged(staff, next.categoryId, next.overrides, next.access)).toBe(false);
  const saved = { ...staff, overrides: { manageShop: true, manageServices: true } };
  expect(memberUnchanged(saved, next.categoryId, next.overrides, next.access)).toBe(true);
});
