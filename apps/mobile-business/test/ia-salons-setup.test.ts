import { warsaw } from './salonCountries';
import { expect, it, vi } from 'vitest';
import type { Location } from '../src/api';
import { salonChanges } from '../src/salon';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { setupState } from '../src/setup';

vi.mock('react-native', () => ({ TextInput: 'input' }));

const location = {
  name: 'Studio',
  addressLine: 'Rynek 1',
  city: 'Łódź',
  postalCode: '90-001',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  phone: 'old extension',
  minLeadMinutes: 0,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 0,
  slotStepMinutes: 15,
  latitude: null,
  longitude: null,
} as Location;

it('restores edited contact fields over fresh salon data and sends only the edited values', () => {
  const draft = new SalonDraft(settingsForm(location));
  draft.change('addressLine', '  Rynek 2  ');
  draft.change('postalCode', ' 91002 ');
  const fresh = { ...location, city: 'Zgierz' };
  const reopened = new SalonDraft(settingsForm(fresh), draft.edits);

  expect(reopened.values.city).toBe('Zgierz');
  expect(salonChanges(fresh, reopened.values, warsaw.postalCodePattern)).toEqual({
    changes: { addressLine: 'Rynek 2', postalCode: '91-002' },
  });
  reopened.change('phone', '123x');
  expect(salonChanges(fresh, reopened.values, warsaw.postalCodePattern)).toEqual({
    problem: 'phone',
  });
  reopened.change('phone', '0048 500-600-700');
  expect(salonChanges(fresh, reopened.values, warsaw.postalCodePattern)).toMatchObject({
    changes: { phone: '+48500600700' },
  });

  const submitted = reopened.values;
  reopened.change('postalCode', '91-003');
  const saved = reopened.afterSave(submitted, {
    ...fresh,
    addressLine: 'Rynek 2',
    phone: '+48500600700',
    postalCode: '91-002',
  });
  expect(saved.edits).toEqual({ postalCode: '91-003' });
});

it('keeps hours open without bookable staff, and requires a boolean online booking flag', () => {
  const steps = setupState({
    services: [],
    staff: [],
    hoursSet: true,
    // @ts-expect-error An incomplete API response sent the flag as text.
    location: { onlineBookingEnabled: 'false' },
  });
  expect(steps).toEqual([
    { step: 'services', done: false },
    { step: 'team', done: false },
    { step: 'hours', done: false },
    { step: 'legal', done: false },
    { step: 'online', done: false },
  ]);
});
