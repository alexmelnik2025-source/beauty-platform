import { describe, expect, it } from 'vitest';
import {
  PERMISSION_KEYS,
  PERMISSIONS,
  SECTION_KEYS,
  STAFF_ACCESS,
  effectivePermissions,
} from '../../api/src/organizations/permissions';
import type { MemberList, PermissionCatalog } from '../src/api';
import {
  draftRights,
  isCustom,
  memberRights,
  memberUnchanged,
  pickLevel,
  STAFF_LEVELS,
} from '../src/rights';

const catalog = {
  permissions: PERMISSION_KEYS.map((key) => ({ key, default: PERMISSIONS[key] })),
  sections: SECTION_KEYS,
} as unknown as PermissionCatalog;
const member = (over: Partial<MemberList[number]> = {}) =>
  ({
    membershipId: 'm',
    role: 'staff',
    access: 'specialist',
    staffCategoryId: null,
    overrides: {},
    ...over,
  }) as MemberList[number];

describe('what the three levels promise, by the server’s own rules', () => {
  it('has the same levels as the server', () => {
    expect([...STAFF_LEVELS].sort()).toEqual([...STAFF_ACCESS].sort());
  });

  const rights = (level: (typeof STAFF_LEVELS)[number], overrides = {}) =>
    effectivePermissions('staff', level, null, overrides);

  it("specialist: own appointments, and the team's calendar to look at", () => {
    const can = rights('specialist');
    expect(Object.keys(can).filter((key) => can[key as keyof typeof can])).toEqual([
      'createOwnAppointments',
      'changeOwnAppointments',
      'viewAllAppointments',
    ]);
  });

  it('specialist pro: the same, plus only the opened sections', () => {
    expect(rights('specialist_pro')).toEqual(rights('specialist'));
    expect(rights('specialist_pro', { manageShop: true })).toEqual({
      ...rights('specialist'),
      manageShop: true,
    });
    expect(rights('specialist', { manageShop: true })).toEqual(rights('specialist'));
  });

  it('reception: everyone’s calendar and clients, no settings and no reports', () => {
    expect(rights('reception')).toMatchObject({
      viewAllAppointments: true,
      manageAllAppointments: true,
      viewClientContacts: true,
      frontDesk: true,
      manageSettings: false,
      viewReports: false,
      viewOwnEarnings: false,
    });
  });
});

describe('rights set one by one', () => {
  it('are never shown as a level', () => {
    const custom = (over: Partial<MemberList[number]>) =>
      isCustom(memberRights(member(over)), catalog);
    expect(custom({})).toBe(false);
    expect(custom({ overrides: { viewClientContacts: true } })).toBe(true);
    expect(custom({ overrides: { createOwnAppointments: false } })).toBe(true);
    expect(custom({ staffCategoryId: 'senior' })).toBe(true);
    // The same as the default changes nothing.
    expect(custom({ overrides: { viewClientContacts: false } })).toBe(false);
    // Sections are what "Pro" is; without "Pro" the server ignores them.
    expect(custom({ access: 'specialist_pro', overrides: { manageShop: true } })).toBe(false);
    expect(custom({ access: 'specialist_pro', overrides: { viewOwnEarnings: true } })).toBe(true);
    // The server ignores them at the reception.
    expect(custom({ access: 'reception', overrides: { viewOwnEarnings: true } })).toBe(false);
  });

  it('stay as they are until the owner picks something', () => {
    const anna = member({ staffCategoryId: 'senior', overrides: { viewClientNotes: true } });
    const same = draftRights(anna, catalog, null);
    expect(same).toEqual(memberRights(anna));
    expect(memberUnchanged(anna, same.categoryId, same.overrides, same.access)).toBe(true);
  });

  it('are replaced by exactly the picked level, also when it is the same one', () => {
    const anna = member({ staffCategoryId: 'senior', overrides: { viewClientNotes: true } });
    expect(draftRights(anna, catalog, pickLevel(anna, catalog, 'specialist'))).toEqual({
      access: 'specialist',
      categoryId: null,
      overrides: {},
    });
  });
});

it('a level never brings back old switches that had no effect', () => {
  // Left over from an earlier "Pro" and from before the reception.
  const hidden = { manageSettings: true, viewAllAppointments: true };
  const desk = member({ access: 'reception', overrides: hidden });
  for (const level of ['specialist', 'specialist_pro'] as const) {
    expect(draftRights(desk, catalog, pickLevel(desk, catalog, level)).overrides).toEqual({});
  }
});

it('picking the saved level again keeps its opened sections', () => {
  const pro = member({ access: 'specialist_pro', overrides: { manageShop: true } });
  expect(pickLevel(pro, catalog, 'specialist_pro')).toBeNull();
  expect(draftRights(pro, catalog, null).overrides).toEqual({ manageShop: true });
  expect(pickLevel(pro, catalog, 'reception')).toEqual({ level: 'reception' });
});

it('sections and exceptions are set over the picked level', () => {
  const draft = {
    ...pickLevel(member(), catalog, 'specialist_pro'),
    exceptions: { viewReports: 'yes', viewClientNotes: 'yes' } as const,
  };
  const next = draftRights(member(), catalog, draft);
  expect(next).toEqual({
    access: 'specialist_pro',
    categoryId: null,
    overrides: { viewReports: true, viewClientNotes: true },
  });
  expect(isCustom(next, catalog)).toBe(true);
});
