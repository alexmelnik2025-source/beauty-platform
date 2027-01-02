import { warsaw } from './salonCountries';
import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { salonChanges, salonForm } from '../src/salon';

const location: Location = {
  id: 'salon',
  organizationId: 'org',
  slug: 'salon',
  name: 'Studio',
  addressLine: 'Rynek 2',
  city: 'Warszawa',
  postalCode: 'old code',
  state: null,
  country: 'PL',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  phone: null,
  email: null,
  description: null,
  minLeadMinutes: 0,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 0,
  slotStepMinutes: 15,
  onlineBookingEnabled: false,
  askMood: false,
  askDrink: false,
  drinks: [],
  askNote: false,
  latitude: null,
  longitude: null,
  languages: [],
  defaultLocale: 'pl',
  reminderHoursBefore: 0,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 0,
  rebookReminderText: null,
  shopFulfillment: [],
  shopReservationDays: 1,
  bookingTerms: null,
  privacyPolicy: null,
  version: 1,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

it('leaves a legacy postal code alone when only the address changes', () => {
  expect(salonChanges(location, { ...salonForm(location), addressLine: 'Rynek 3' })).toEqual({
    changes: { addressLine: 'Rynek 3' },
  });
});

it.each([
  ['Europe/Warsaw', '1234', { problem: 'postalCode' }],
  ['Europe/Warsaw', '12345', { changes: { postalCode: '12-345' } }],
  ['America/Toronto', 'M5V 2T6', { changes: { postalCode: 'M5V 2T6' } }],
] as const)('validates an edited postal code for %s', (timezone, postalCode, result) => {
  const saved = { ...location, timezone };
  expect(
    salonChanges(
      saved,
      { ...salonForm(saved), postalCode },
      timezone === warsaw.timezone ? warsaw.postalCodePattern : undefined,
    ),
  ).toEqual(result);
});
