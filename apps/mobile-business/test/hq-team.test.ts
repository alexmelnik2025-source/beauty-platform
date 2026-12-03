import { describe, expect, it } from 'vitest';
import { canMoveSpecialist, mayCancelInvitation } from '../src/team';

describe('team invitations', () => {
  it.each([
    ['owner', [true, true, true]],
    ['manager', [false, false, true]],
    ['staff', [false, false, false]],
  ] as const)('checks which invitations a %s may cancel', (role, expected) => {
    const invitedRoles = ['owner', 'manager', 'staff'] as const;
    expect(invitedRoles.map((invited) => mayCancelInvitation(role, invited))).toEqual(expected);
  });
});

describe('team hours list', () => {
  it('only enables arrows between neighbours in the same booking group', () => {
    const team = [true, true, false, false].map((active) => ({ active }));
    expect(
      team.map((_, i) => [canMoveSpecialist(team, i, -1), canMoveSpecialist(team, i, 1)]),
    ).toEqual([
      [false, true],
      [true, false],
      [false, true],
      [true, false],
    ]);
    expect(canMoveSpecialist([], 0, 1)).toBe(false);
  });
});
