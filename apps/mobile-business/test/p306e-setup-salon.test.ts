import { expect, it } from 'vitest';
import type { Location, ServiceList, StaffList } from '../src/api';
import { salonChanges, salonForm } from '../src/salon';
import { bookableStaff, setupState } from '../src/setup';

const services = [{ id: 'cut', active: true }] as ServiceList;
const anna = { id: 'a', active: true, serviceIds: ['cut'] } as StaffList[number];
const salon = {
  name: 'Salon',
  city: 'Warszawa',
  addressLine: 'Bema 1',
  postalCode: '01-233',
  minLeadMinutes: 0,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 0,
  latitude: 52,
} as Location;

it('checks hours once per specialist, keeping the first eligible row on each run', () => {
  const jan = { ...anna, id: 'b' };
  const staff = [{ ...anna, serviceIds: [] }, anna, jan, { ...anna }];
  expect(bookableStaff(services, staff)).toEqual([anna, jan]);
  expect(bookableStaff(services, staff)).toEqual([anna, jan]);
});

it('keeps the legal and online steps open when the salon response is empty', () => {
  const steps = setupState({
    // @ts-expect-error Empty location response.
    location: null,
    services,
    staff: [anna],
    hoursSet: true,
  });
  expect(steps.filter((s) => !s.done).map((s) => s.step)).toEqual(['legal', 'online']);
});

it('saves unrelated edits without clearing a partial map point and accepts a replacement', () => {
  const form = salonForm(salon);
  expect(form.coordinates).toBe('');
  expect(salonChanges(salon, { ...form, name: 'New' })).toEqual({ changes: { name: 'New' } });
  expect(salonChanges(salon, { ...form, coordinates: '52, 0' })).toEqual({
    changes: { latitude: 52, longitude: 0 },
  });
});

it('does not trim or overwrite a non-text policy on a repeated save', () => {
  // @ts-expect-error The API returned an object instead of policy text.
  const saved: Location = { ...salon, longitude: 21, privacyPolicy: { content: 'Policy' } };
  const form = salonForm(saved);
  expect(form.privacyPolicy).toBe('');
  expect(salonChanges(saved, form)).toEqual({ changes: {} });
  expect(salonChanges(saved, { ...form, privacyPolicy: ' Policy ' })).toEqual({
    changes: { privacyPolicy: 'Policy' },
  });
});
