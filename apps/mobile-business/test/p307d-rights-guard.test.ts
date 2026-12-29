import { expect, it } from 'vitest';
import type { CancellationGuard, MemberList, StaffCategoryList } from '../src/api';
import { guardForm, hasRule, mayManageGuard, ruleLines } from '../src/guard';
import { DICTIONARIES } from '../src/i18n';
import { categoryForm, effective, exceptionOf, specialistsWithAccess } from '../src/rights';

it.each(['unknown', '', null, undefined])(
  'denies guard access for role %j even with a grant',
  (role) => {
    expect(mayManageGuard(role as 'staff', true)).toBe(false);
  },
);

it('requires a boolean staff grant', () => {
  expect(mayManageGuard('staff', 'false' as unknown as boolean)).toBe(false);
});

it('does not count missing thresholds as rules', () => {
  const settings = {} as CancellationGuard;
  expect(guardForm(settings).windowDays).toBe('30');
  expect(hasRule(settings)).toBe(false);
  expect(ruleLines(settings, DICTIONARIES.pl)).toEqual([]);
  expect(guardForm(settings)).toMatchObject({ changesOn: false, lateOn: false, noShowsOn: false });
});

it('returns no staff for an empty response', () => {
  expect(specialistsWithAccess(null as unknown as MemberList, 'loc')).toEqual([]);
});

it('requires an exact location in an array and skips incomplete entries', () => {
  const staff = { role: 'staff', status: 'active', locationIds: ['loc'], user: { name: 'A' } };
  const members = [
    { ...staff, locationIds: 'loc-other' },
    { ...staff, locationIds: undefined },
    null,
    { ...staff, user: null },
    staff,
  ] as unknown as MemberList;
  expect(specialistsWithAccess(members, 'loc')).toEqual([staff]);
});

const key = 'createOwnAppointments';
const catalog = [{ key: 'createOwnAppointments' as const, default: true }];
const invalid = { [key]: 'false' } as unknown as Record<typeof key, boolean>;

it('does not display malformed exceptions as grants or inherit a positive default', () => {
  expect(exceptionOf(invalid, key)).toBe('no');
  expect(effective(catalog, null, invalid)[key]).toBe(false);
  expect(effective(catalog, null, {})[key]).toBe(true);
});

it('does not mark malformed category permissions as granted', () => {
  const category = { permissions: invalid } as StaffCategoryList[number];
  expect(categoryForm(category, catalog).permissions[key]).toBe(false);
  expect(effective(catalog, category, {})[key]).toBe(false);
});

it('does not infer grants when the entire overrides response is missing', () => {
  expect(effective(catalog, null, null as unknown as typeof invalid)[key]).toBe(false);
  expect(effective(catalog, null, { [key]: null } as unknown as typeof invalid)[key]).toBe(false);
});

it('does not count a missing guard response as a configured rule', () => {
  expect(hasRule(null as unknown as CancellationGuard)).toBe(false);
});

it('does not grant a missing exception response', () => {
  expect(exceptionOf(null as unknown as MemberList[number]['overrides'], key)).toBe('no');
});
