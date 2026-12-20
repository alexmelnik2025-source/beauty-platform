import { warsaw, prague } from './salonCountries';
import { describe, expect, it } from 'vitest';
import { currencyForTimeZone, regionForTimeZone, salonZoneOf } from '../src/country';
import {
  emptyNewSalon,
  newSalonBodies,
  normalizePostalCode,
  withTimeZone,
  withCountry,
} from '../src/newSalon';

const filled = {
  ...emptyNewSalon(warsaw),
  orgName: ' GESTALT ',
  addressLine: 'ul. Józefa Bema 91',
  city: 'Warszawa',
  postalCode: '01233',
};

describe('"Załóż salon" (task 350)', () => {
  it('keeps legacy timezone labels separate from the registration defaults', () => {
    expect(salonZoneOf('Europe/Prague')).toBe('Europe/Prague');
    expect(salonZoneOf('Europe/Kyiv')).toBe('Europe/Kiev');
    expect(salonZoneOf('America/New_York')).toBe('Europe/Warsaw');
    expect(salonZoneOf(undefined)).toBe('Europe/Warsaw');
    expect(regionForTimeZone('Europe/Kyiv')).toBe('UA');
    expect(currencyForTimeZone('Europe/Kiev')).toBe('UAH');
    expect(currencyForTimeZone('Europe/Berlin')).toBe('EUR');
    expect(emptyNewSalon()).toMatchObject({ country: '', currency: '', company: '' });
    expect(emptyNewSalon(prague)).toMatchObject({ country: 'CZ', currency: 'CZK' });
  });

  it('changes the market with the salon country independently of company and time zone', () => {
    const czech = withCountry(filled, prague);
    expect(czech).toMatchObject({ country: 'CZ', currency: 'CZK', company: 'PL' });
    const changed = withTimeZone(czech, 'Europe/Budapest');
    expect(changed).toMatchObject({ timezone: 'Europe/Budapest', currency: 'CZK', country: 'CZ' });
    expect(newSalonBodies(changed, 'pl')).toMatchObject({
      organization: { country: 'PL' },
      location: { country: 'CZ', currency: 'CZK' },
    });
  });

  it('checks Polish postal codes and adds the dash', () => {
    expect(normalizePostalCode('01233', warsaw.postalCodePattern)).toBe('01-233');
    expect(normalizePostalCode(' 01-233 ', warsaw.postalCodePattern)).toBe('01-233');
    expect(normalizePostalCode('1-233', warsaw.postalCodePattern)).toBeNull();
    expect(normalizePostalCode('110 00', prague.postalCodePattern)).toBe('110 00');
    expect(normalizePostalCode('11', prague.postalCodePattern)).toBeNull();
  });

  it('builds the company and the salon; an empty salon name is the company’s', () => {
    expect(newSalonBodies(filled, 'uk')).toEqual({
      organization: { name: 'GESTALT', country: 'PL' },
      location: {
        name: 'GESTALT',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        timezone: 'Europe/Warsaw',
        country: 'PL',
        currency: 'PLN',
        defaultLocale: 'uk',
      },
    });
    expect(newSalonBodies({ ...filled, locationName: 'Gestalt Bema' }, 'pl')).toMatchObject({
      location: { name: 'Gestalt Bema' },
    });
  });

  it('keeps the full company name, salon name and address at their respective limits', () => {
    const orgName = 'Ż'.repeat(120);
    const locationName = 'Ж'.repeat(100);
    const addressLine = 'Ł'.repeat(200);
    const form = { ...filled, orgName, locationName, addressLine };
    expect(newSalonBodies(form, 'pl')).toMatchObject({
      organization: { name: orgName },
      location: { name: locationName, addressLine },
    });
    expect(newSalonBodies({ ...form, orgName: orgName + 'a' }, 'pl')).toEqual({
      problem: 'orgName',
    });
    expect(newSalonBodies({ ...form, addressLine: addressLine + 'a' }, 'pl')).toEqual({
      problem: 'address',
    });
  });

  it('checks the fallback name against the salon limit when the separate name is blank', () => {
    const orgName = 'Ł'.repeat(100);
    const form = { ...filled, orgName, locationName: '  ' };
    expect(newSalonBodies(form, 'pl')).toMatchObject({ location: { name: orgName } });
    expect(newSalonBodies({ ...form, orgName: orgName + 'a' }, 'pl')).toEqual({
      problem: 'locationName',
    });
  });

  it('accepts a street without a house number when creating a salon', () => {
    expect(
      newSalonBodies({ ...filled, addressLine: '  Rynek Starego Miasta  ' }, 'pl'),
    ).toMatchObject({
      location: { addressLine: 'Rynek Starego Miasta' },
    });
  });

  it('names the first missing field', () => {
    expect(newSalonBodies({ ...filled, orgName: ' ' }, 'pl')).toEqual({ problem: 'orgName' });
    expect(newSalonBodies({ ...filled, locationName: 'x'.repeat(101) }, 'pl')).toEqual({
      problem: 'locationName',
    });
    expect(newSalonBodies({ ...filled, addressLine: '' }, 'pl')).toEqual({ problem: 'address' });
    expect(newSalonBodies({ ...filled, city: '' }, 'pl')).toEqual({ problem: 'city' });
    expect(newSalonBodies({ ...filled, postalCode: 'abc' }, 'pl')).toEqual({
      problem: 'postalCode',
    });
  });
});
