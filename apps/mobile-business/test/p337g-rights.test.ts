import { expect, it } from 'vitest';
import type { GuardedClients, MemberList, PermissionCatalog } from '../src/api';
import { alreadyReleased, mayManageGuard, pendingRequest, unconfirmedWrite } from '../src/guard';
import { draftRights, memberUnchanged, specialistsWithAccess } from '../src/rights';
import { permissionDifferences } from '../src/screens/permissionDifferences';

const catalog = { permissions: [], sections: ['manageSettings'] } as unknown as PermissionCatalog;
const staff = {
  role: 'staff',
  status: 'active',
  locationIds: ['loc'],
  user: { name: 'Jan' },
  access: 'specialist_pro',
  staffCategoryId: null,
  overrides: { manageSettings: true, sellVouchers: true },
} as MemberList[number];

it('drops settings access on a level change while retaining the separate voucher grant', () => {
  const next = draftRights(staff, catalog, { level: 'specialist' });
  expect(mayManageGuard(staff.role, staff.overrides.manageSettings)).toBe(true);
  expect(mayManageGuard(staff.role, next.overrides.manageSettings)).toBe(false);
  expect(permissionDifferences([], null, next.overrides)).toEqual([['sellVouchers', true]]);
  const changed = { ...staff, role: 'former_staff' } as unknown as MemberList[number];
  expect(specialistsWithAccess([changed], 'loc')).toEqual([]);
  expect(mayManageGuard(changed.role, changed.overrides.manageSettings)).toBe(false);
});

it('can open and change a level after a refresh omits the personal rights map', () => {
  const member = { ...staff, overrides: undefined } as unknown as MemberList[number];
  const current = draftRights(member, catalog, null);
  expect(memberUnchanged(member, null, current.overrides)).toBe(true);
  expect(memberUnchanged(member, null, {})).toBe(false);
  expect(draftRights(member, catalog, { level: 'specialist' }).overrides).toEqual({});
});

it('does not present array indices as granted permissions', () => {
  expect(
    permissionDifferences([], null, [true] as unknown as MemberList[number]['overrides']),
  ).toEqual([]);
});

it('reuses the same request on a double tap or a lost response, but not after changes', () => {
  const first = pendingRequest(null, 'guard', { enabled: true });
  expect(pendingRequest(first, 'guard', { enabled: true })).toBe(first);
  expect(unconfirmedWrite(new Error('offline'))).toBe(true);
  expect(pendingRequest(first, 'guard', { enabled: false }).key).not.toBe(first.key);
});

it('requires a newer release before treating an uncertain write as successful', () => {
  const previous = '2026-12-31T03:20:00Z';
  const confirmed = (releasedAt: string) =>
    alreadyReleased(
      {
        items: [{ customerId: 'jan', releasedAt }],
      } as GuardedClients,
      'jan',
      previous,
    );
  expect(confirmed('2026-12-30T03:20:00Z')).toBe(false);
  expect(confirmed('2026-12-31T04:20:00+01:00')).toBe(false);
  expect(confirmed('invalid')).toBe(false);
  expect(confirmed('2026-12-31T03:20:00.001Z')).toBe(true);
});
