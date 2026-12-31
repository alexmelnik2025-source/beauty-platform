import { expect, it, vi } from 'vitest';
import type { StaffList } from '../src/api';
import {
  flags,
  languagesChanged,
  saveLanguages,
  selectedLanguages,
  toggleLanguage,
  toggleLanguageEdit,
} from '../src/profile';
import {
  appliedProfileChange,
  profileChanges,
  profileForm,
  teamForProfiles,
} from '../src/staffProfile';

type Staff = StaffList[number];
const person = {
  id: 'me',
  displayName: 'Ada',
  active: true,
  sortOrder: 1,
  specialties: ['barber'],
  serviceIds: ['cut'],
} as Staff;

it.each([null, undefined, 42])(
  'requires a valid name when the profile has no photo and name is %j',
  (displayName) => {
    const staff = { ...person, displayName } as unknown as Staff;
    const form = profileForm(staff);
    expect(form.displayName).toBe('');
    expect(teamForProfiles([person, staff])).toEqual([staff, person]);
    expect(profileChanges(staff, { ...form, displayName: ' \n\u00a0' })).toEqual({
      problem: 'noName',
    });
  },
);

it('trims before checking the name limit and preserves long text and internal spaces', () => {
  const form = profileForm(person);
  const name = 'Я'.repeat(80);
  const bio = 'A  B\n'.repeat(180).trim();
  expect(
    profileChanges(person, {
      ...form,
      displayName: ' ' + name + ' ',
      bio: ' ' + bio + ' ',
      customSpecialty: '  Hair  art  ',
    }),
  ).toEqual({
    change: { displayName: name, bio, customSpecialty: 'Hair  art' },
    serviceIds: null,
  });
  expect(profileChanges(person, { ...form, displayName: name + 'a' })).toEqual({
    problem: 'noName',
  });
});

it.each([
  {},
  { specialties: null, serviceIds: null },
  { specialties: 'barber', serviceIds: 'cut' },
])('does not invent or clear assignments on a partial profile %j', (fields) => {
  const staff = { id: 'me', displayName: 'Ada', active: true, ...fields } as unknown as Staff;
  const form = profileForm(staff);
  expect(form.specialties).toEqual([]);
  expect(form.serviceIds).toEqual([]);
  expect(profileChanges(staff, { ...form, bio: '  New  ' })).toEqual({
    change: { bio: 'New' },
    serviceIds: null,
  });
  expect(appliedProfileChange(staff, { specialties: [] })).toBe(false);
});

it.each(['pl', {}])('ignores a non-list language field %j while editing', (value) => {
  const saved = value as unknown as Staff['languages'];
  expect(selectedLanguages(saved, {})).toEqual([]);
  expect(flags(saved)).toBe('');
  expect(languagesChanged(saved, [])).toBe(false);
  expect(toggleLanguage(saved, 'uk')).toEqual(['uk']);
  expect(toggleLanguageEdit(saved, {}, 'pl')).toEqual({ pl: true });
});

it('drops a double toggle so that later profile data wins', () => {
  const first = toggleLanguageEdit(['pl'], {}, 'pl');
  const second = toggleLanguageEdit(['pl'], first, 'pl');
  expect(selectedLanguages(['uk', 'en'], second)).toEqual(['uk', 'en']);
  expect(first).toEqual({ pl: false });
});

it('requires confirmation of a clear after failure and allows a retry', async () => {
  const lost = new Error('offline');
  const updated = { ...person, languages: [] };
  const api = {
    setStaffLanguages: vi.fn().mockRejectedValueOnce(lost).mockResolvedValueOnce(updated),
    staff: vi.fn().mockResolvedValue([person]),
  };
  const save = () => saveLanguages(api, 'org', 'location', 'me', []);
  await expect(save()).rejects.toBe(lost);
  await expect(save()).resolves.toBe(updated);
  expect(api.staff).toHaveBeenCalledTimes(1);
});
