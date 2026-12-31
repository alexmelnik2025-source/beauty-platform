import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { salonChanges, salonForm, saveProblem } from '../src/salon';

function response(fields: Record<string, unknown> = {}) {
  return {
    name: 'Salon',
    city: 'Warszawa',
    addressLine: 'Bema 1',
    postalCode: '01-233',
    minLeadMinutes: 0,
    bookingHorizonDays: 30,
    clientCancelDeadlineMinutes: 0,
    ...fields,
  } as Location;
}

it('keeps missing required fields editable and reports validation errors without throwing', () => {
  const saved = {} as Location;
  const form = salonForm(saved);
  expect(form).toMatchObject({
    name: '',
    addressLine: '',
    city: '',
    postalCode: '',
    minLeadMinutes: '',
    bookingHorizonDays: '',
    clientCancelDeadlineMinutes: '',
  });
  expect(salonChanges(saved, form)).toEqual({ problem: 'name' });
  const invalid = response({ bookingHorizonDays: {} });
  expect(salonChanges(invalid, salonForm(invalid))).toEqual({ problem: 'horizon' });
});

it('does not send fallback values when editing another field', () => {
  const saved = response({
    phone: 123,
    description: {},
    country: null,
    timezone: [],
    currency: false,
    askMood: 'false',
    askDrink: 1,
    onlineBookingEnabled: 'true',
    latitude: 91,
    longitude: 20,
  });
  const form = salonForm(saved);
  expect(form).toMatchObject({
    phone: '',
    description: '',
    country: '',
    timezone: '',
    currency: '',
    askMood: false,
    askDrink: false,
    askNote: false,
    onlineBookingEnabled: false,
    coordinates: '',
  });
  expect(salonChanges(saved, { ...form, city: 'Łódź' })).toEqual({ changes: { city: 'Łódź' } });
  expect(
    salonChanges(saved, { ...form, phone: '+48500600700', coordinates: '0, 0', askMood: true }),
  ).toEqual({ changes: { phone: '+48500600700', latitude: 0, longitude: 0, askMood: true } });
});

it('handles a non-list menu both on opening and saving', () => {
  const saved = response({ drinkMenu: {} });
  const form = salonForm(saved);
  expect(form.drinkMenu).toEqual([]);
  expect(salonChanges(saved, form)).toEqual({ changes: {} });
});

it('isolates cached data from edits and retries only the intended changes after a disconnect', () => {
  const saved = response({
    drinkMenu: [
      null,
      { id: 'x', name: 42 },
      { name: 'No id' },
      { id: 'a', name: 'Tea', photoUrl: 42 },
      { id: 'a', name: 'Duplicate' },
    ],
    drinks: ['tea', null, 'unknown', 'tea'],
    languages: ['pl', 'xx', false, 'pl'],
  });
  const original = structuredClone(saved);
  const form = salonForm(saved);
  expect(form.drinkMenu).toEqual([{ id: 'a', key: 'a', name: 'Tea', photoUrl: null }]);
  expect(form.drinks).toEqual(['tea']);
  expect(form.languages).toEqual(['pl']);
  expect(salonChanges(saved, form)).toEqual({ changes: {} });
  form.drinkMenu[0]!.name = ' Coffee ';
  form.drinks.push('coffee');
  form.languages.push('en');
  const changes = {
    drinkMenu: [{ id: 'a', name: 'Coffee' }],
    drinks: ['tea', 'coffee'],
    languages: ['pl', 'en'],
  };
  expect(salonChanges(saved, form)).toEqual({ changes });
  expect(saveProblem(new Error('offline'))).toBe('other');
  expect(salonChanges(saved, form)).toEqual({ changes });
  expect(saved).toEqual(original);
  expect(salonChanges(response(changes), form)).toEqual({ changes: {} });
});
