import { expect, it } from 'vitest';
import type { Invitation, MemberList, StaffList } from '../src/api';
import { saveLanguages, toggleLanguageEdit } from '../src/profile';
import { profileChanges, profileForm, teamForProfiles } from '../src/staffProfile';
import { teamOf } from '../src/team';

const staff = {
  id: 's',
  active: true,
  displayName: 'Ada',
  sortOrder: 1,
  specialties: [],
  serviceIds: [],
  bio: '',
  customSpecialty: '  ',
} as unknown as StaffList[number];
const invite = {
  id: 'i',
  staffMemberId: staff.id,
  status: 'pending',
  locationIds: ['loc'],
} as Invitation;

it('keeps pending invitations cancellable when the profile disappears or gains an account', () => {
  expect(teamOf([], [], [invite], 'loc').invitations).toEqual([invite]);
  expect(teamOf([{ ...staff, userId: 'u' }], [], [invite], 'loc').invitations).toEqual([invite]);
});

it('only hides the invitation actually shown beside the specialist', () => {
  const second = { ...invite, id: 'second' };
  expect(teamOf([staff], [], [invite, second], 'loc').invitations).toEqual([second]);
});

it('sorts members even when a name is absent', () => {
  const members = ['Ada', null].map((name, i) => ({
    role: 'manager',
    locationIds: ['loc'],
    user: { id: String(i), name },
  })) as MemberList;
  expect(teamOf([], members, [], 'loc').managers).toHaveLength(2);
});

it('does not send untouched empty fields when changing availability', () => {
  expect(profileChanges(staff, { ...profileForm(staff), active: false })).toEqual({
    change: { active: false },
    serviceIds: null,
  });
});

it('handles a missing display name in the roster and requires it before saving', () => {
  const unnamed = { ...staff, id: 'unnamed', displayName: null } as unknown as StaffList[number];
  expect(teamForProfiles([staff, unnamed])).toHaveLength(2);
  expect(profileChanges(unnamed, profileForm(unnamed))).toEqual({ problem: 'noName' });
});

it('allows the first language edit when the saved field is missing', () => {
  expect(toggleLanguageEdit(staff.languages, {}, 'pl')).toEqual({ pl: true });
});

it('requires an explicit empty list on the same profile to confirm a lost clear response', async () => {
  const lost = new Error('lost');
  const save = (rows: StaffList) =>
    saveLanguages(
      {
        staff: async () => rows,
        setStaffLanguages: async () => {
          throw lost;
        },
      },
      'org',
      'loc',
      's',
      [],
    );
  await expect(save([{ ...staff, id: 'other', languages: [] }])).rejects.toBe(lost);
  await expect(save([staff])).rejects.toBe(lost);
  await expect(save([{ ...staff, languages: [] }])).resolves.toMatchObject({
    id: 's',
    languages: [],
  });
});
