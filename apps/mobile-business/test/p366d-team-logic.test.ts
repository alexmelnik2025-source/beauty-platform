import { expect, it } from 'vitest';
import type { Invitation } from '../src/api';
import { teamOf, type Member, type Specialist } from '../src/team';

const salon = 'salon';

function member(id: string, role: Member['role'], name: string): Member {
  return { membershipId: id, user: { id, name }, role, locationIds: [salon] } as Member;
}

function profile(id: string, sortOrder: number, userId: string | null = null): Specialist {
  return { id, displayName: id, active: true, sortOrder, userId } as Specialist;
}

function pending(id: string, staffMemberId: string | null): Invitation {
  return {
    id,
    staffMemberId,
    role: 'staff',
    status: 'pending',
    locationIds: [salon],
  } as Invitation;
}

it('keeps access by role and pending invitations in response order without specialists', () => {
  const owner = member('o', 'owner', 'Zofia');
  const manager = member('m', 'manager', 'Marta');
  const staff = member('s', 'staff', 'Anna');
  const first = pending('z', 'missing-profile');
  const second = pending('a', null);
  const revoked = { ...pending('b', null), status: 'revoked' as const };

  expect(teamOf([], [staff, manager, owner], [first, revoked, second], salon)).toEqual({
    specialists: [],
    managers: [owner, manager, staff],
    invitations: [first, second],
  });
});

it('compares the full name beyond a long shared prefix and preserves specialist names', () => {
  const prefix = 'Łucja Олена '.repeat(100);
  const z = member('1', 'manager', prefix + 'Z');
  const a = member('2', 'manager', prefix + 'A');
  const specialist = { ...profile('s', 0), displayName: prefix + 'Anna' };

  const team = teamOf([specialist], [z, a], [], salon);
  expect(team.managers.map((m) => m.user.name)).toEqual([prefix + 'A', prefix + 'Z']);
  expect(team.specialists.map((row) => row.staff.displayName)).toEqual([prefix + 'Anna']);
});

it('does not attach unknown roles to accounts or use them to restore inactive profiles', () => {
  const unknown = 'observer' as Member['role'];
  const active = profile('a', 1, 'u1');
  const inactive = { ...profile('b', 0, 'u2'), active: false };
  const members = [member('u1', unknown, 'Anna'), member('u2', unknown, 'Beata')];

  expect(teamOf([active, inactive], members, [], salon)).toEqual({
    specialists: [{ staff: active, state: 'account', member: null }],
    managers: [],
    invitations: [],
  });
});

it('skips incomplete invitations before matching a valid one to the same profile', () => {
  const staff = profile('s', 0);
  const valid = pending('valid', staff.id);
  const missingStatus = {
    id: 'partial',
    staffMemberId: staff.id,
    locationIds: [salon],
  } as Invitation;
  const invitations = [pending(' ', staff.id), missingStatus, valid];

  expect(teamOf([staff], [], invitations, salon)).toEqual({
    specialists: [{ staff, state: 'invited', invitation: valid }],
    managers: [],
    invitations: [],
  });
});

it('keeps ties in input order across access states without reordering the source list', () => {
  const z = profile('z', 10);
  const a = profile('a', 10, 'u');
  const first = profile('first', 2);
  const staff = [z, first, a];
  const team = teamOf(staff, [member('u', 'staff', 'Anna')], [pending('i', z.id)], salon);

  expect(team.specialists.map((row) => row.staff.id)).toEqual(['first', 'z', 'a']);
  expect(staff.map((s) => s.id)).toEqual(['z', 'first', 'a']);
});
