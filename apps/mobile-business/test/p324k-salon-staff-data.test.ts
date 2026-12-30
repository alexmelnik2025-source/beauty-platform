import { expect, it } from 'vitest';
import type { StaffList } from '../src/api';
import { emptyNewSalon, newSalonBodies, recoveredOrganization } from '../src/newSalon';
import { appliedProfileChange, movedOrder, profileChanges, profileForm } from '../src/staffProfile';
import { warsaw } from './salonCountries';

const salon = {
  ...emptyNewSalon(warsaw),
  orgName: ' A ',
  addressLine: ' B ',
  city: ' C ',
  postalCode: '01233',
};

it('checks trimmed limits including the company name used for a blank location', () => {
  const orgName = 'a'.repeat(101);
  expect(newSalonBodies({ ...salon, orgName, locationName: '  ' }, 'pl')).toEqual({
    problem: 'locationName',
  });
  expect(
    newSalonBodies({ ...salon, orgName, locationName: ' D ', addressLine: 'b'.repeat(200) }, 'pl'),
  ).toMatchObject({ location: { name: 'D', postalCode: '01-233' } });
  expect(newSalonBodies({ ...salon, city: '  ' }, 'pl')).toEqual({ problem: 'city' });
  expect(newSalonBodies({ ...salon, addressLine: 'b'.repeat(201) }, 'pl')).toEqual({
    problem: 'address',
  });
});

it('rejects unusable postal rules without accepting unchecked input or throwing', () => {
  for (const postalCodePattern of ['[', 123, {}]) {
    expect(
      newSalonBodies({ ...salon, postalCodePattern: postalCodePattern as string }, 'pl'),
    ).toEqual({ problem: 'postalCode' });
  }
});

it('does not retry organization creation on an incomplete response', () => {
  expect(
    recoveredOrganization({ name: 'A', previousIds: [] }, [
      { id: '1', name: 'A', role: 'owner' },
      { id: '2' } as never,
    ]),
  ).toBe('ambiguous');
});

const staff = {
  id: 'a',
  displayName: 'Ada',
  active: true,
  specialties: ['barber'],
  serviceIds: ['s'],
} as StaffList[number];

it('checks the same trimmed name limit as the editor', () => {
  const form = profileForm(staff);
  for (const displayName of ['  ', 'a'.repeat(81)]) {
    expect(profileChanges(staff, { ...form, displayName })).toEqual({ problem: 'noName' });
  }
  const name = 'a'.repeat(80);
  expect(profileChanges(staff, { ...form, displayName: ' ' + name + ' ' })).toEqual({
    change: { displayName: name },
    serviceIds: null,
  });
});

it('keeps malformed optional text out of unrelated updates', () => {
  const row = { ...staff, bio: 42, customSpecialty: {} } as unknown as StaffList[number];
  const form = profileForm(row);
  expect(form).toMatchObject({ bio: '', customSpecialty: '' });
  expect(profileChanges(row, { ...form, active: false })).toEqual({
    change: { active: false },
    serviceIds: null,
  });
});

it('requires an explicit specialty list to confirm a clear after a lost response', () => {
  for (const specialties of [undefined, null, '']) {
    const row = { ...staff, specialties } as unknown as StaffList[number];
    expect(appliedProfileChange(row, { specialties: [] })).toBe(false);
    expect(appliedProfileChange(row, { active: true })).toBe(true);
  }
  expect(appliedProfileChange({ ...staff, specialties: [] }, { specialties: [] })).toBe(true);
});

it('never submits an order with missing or repeated staff ids', () => {
  for (const id of ['a', '  ', undefined]) {
    expect(movedOrder([staff, { ...staff, id } as StaffList[number]], 'a', 1)).toBeNull();
  }
});
