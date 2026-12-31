import { expect, it } from 'vitest';
import { salonTimeZones, salonZoneOf } from '../src/country';
import { emptyNewSalon, withCountry, newSalonBodies, recoveredOrganization } from '../src/newSalon';
import { workOutcome } from '../src/salonPhotos';
import { warsaw } from './salonCountries';

it('keeps an unfamiliar server market distinct from the phone fallback and company country', () => {
  const market = {
    country: 'XK',
    name: 'Kosovo',
    currency: 'EUR',
    timezone: 'Europe/Pristina',
    postalCodePattern: '^[0-9]{5}$',
  };
  expect(salonZoneOf(market.timezone)).toBe('Europe/Warsaw');
  expect(salonTimeZones('en', market.timezone)).toContainEqual({
    timeZone: market.timezone,
    label: market.timezone,
  });
  const form = withCountry(
    {
      ...emptyNewSalon(warsaw),
      orgName: 'Studio',
      city: 'Pristina',
      addressLine: 'Street 1',
      postalCode: '10000',
    },
    market,
  );
  expect(newSalonBodies(form, 'uk')).toMatchObject({
    organization: { country: 'PL' },
    location: {
      country: 'XK',
      currency: 'EUR',
      timezone: market.timezone,
      postalCode: '10000',
      defaultLocale: 'uk',
    },
  });
});

it('waits for complete confirmation after losing the company or portfolio response', () => {
  const owner = { id: 'new', name: 'Studio', role: 'owner' };
  const attempt = { name: owner.name, previousIds: ['old'] };
  const old = { ...owner, id: 'old' };
  expect(recoveredOrganization(attempt, [old])).toBeNull();
  expect(recoveredOrganization(attempt, [old, { ...owner, name: ' ' }])).toBe('ambiguous');
  expect(recoveredOrganization(attempt, [old, owner])).toEqual(owner);
  const photo = { id: 'new', url: '/photo', caption: 'Style', serviceName: 'Cut' };
  const prior = { ...photo, id: 'old' };
  const check = (photos: (typeof photo)[]) =>
    workOutcome([prior], photos, photo.caption, photo.serviceName, true);
  expect(check([prior])).toBe('missing');
  expect(check([prior, { ...photo, serviceName: ' ' }])).toBe('unknown');
  expect(check([prior, photo])).toBe('saved');
});
