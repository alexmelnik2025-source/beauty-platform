import { expect, it } from 'vitest';
import type { MemberList } from '../src/api';
import { mayManageGuard } from '../src/guard';
import { DICTIONARIES } from '../src/i18n';
import { overrideLabel, specialistsWithAccess } from '../src/rights';

it('lists staff of every level (the reception too, so its level can be changed back) and older memberships', () => {
  const members = ['owner', 'manager', 'reception', 'specialist_pro', 'specialist', undefined].map(
    (access, i) => ({
      access,
      role: access === 'owner' || access === 'manager' ? access : 'staff',
      user: { name: String(i) },
      locationIds: ['loc'],
      status: 'active',
    }),
  ) as MemberList;
  expect(specialistsWithAccess(members, 'loc').map((m) => m.access)).toEqual([
    'reception',
    'specialist_pro',
    'specialist',
    undefined,
  ]);
});

it('uses translated labels for granted sections in every business language', () => {
  for (const t of Object.values(DICTIONARIES)) {
    expect(
      ['manageSettings', 'manageShop', 'viewReports', 'manageServices', 'manageTeam'].map((key) =>
        overrideLabel(key, t),
      ),
    ).toEqual([
      t.navigation.settings,
      t.businessMenu.shop,
      t.reports.open,
      t.services.open,
      t.team.open,
    ]);
  }
});

it('recognizes settings access granted to a specialist', () => {
  expect(mayManageGuard('staff', true)).toBe(true);
  expect(mayManageGuard('staff', false)).toBe(false);
});
