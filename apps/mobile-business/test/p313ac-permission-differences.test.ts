import { expect, it } from 'vitest';
import type { MemberList, StaffCategoryList } from '../src/api';
import { permissionDifferences } from '../src/screens/permissionDifferences';

const category: StaffCategoryList[number] = {
  id: 'senior',
  name: 'Senior',
  memberCount: 1,
  version: 1,
  permissions: { viewClientNotes: true, viewClientHistory: true },
};

it('uses category values even when the catalog omits those permissions', () => {
  const overrides = Object.freeze({
    viewClientNotes: false,
    viewReports: true,
    viewClientHistory: true,
    sellVouchers: true,
    createOwnAppointments: false,
  });
  expect(
    permissionDifferences([{ key: 'createOwnAppointments', default: true }], category, overrides),
  ).toEqual([
    ['viewClientNotes', false],
    ['viewReports', true],
    ['sellVouchers', true],
    ['createOwnAppointments', false],
  ]);
});

it('ignores non-boolean category values like the server does', () => {
  const permissions = { viewClientNotes: 'false' } as unknown as typeof category.permissions;
  expect(
    permissionDifferences(
      [{ key: 'viewClientNotes', default: false }],
      { ...category, permissions },
      { viewClientNotes: false },
    ),
  ).toEqual([]);
});

it('shows no differences when the member response omits overrides', () => {
  const missing = undefined as unknown as MemberList[number]['overrides'];
  expect(permissionDifferences([], category, missing)).toEqual([]);
});
