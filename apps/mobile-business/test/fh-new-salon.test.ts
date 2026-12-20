import { warsaw, prague } from './salonCountries';
import { expect, it, vi } from 'vitest';
import {
  currencyForTimeZone,
  currencyName,
  matching,
  salonTimeZones,
  salonZoneOf,
} from '../src/country';
import { readDraft, writeDraft } from '../src/formDrafts';
import { emptyNewSalon, newSalonBodies, normalizePostalCode, withTimeZone } from '../src/newSalon';

// formDrafts reads Platform from React Native; these tests only need the pure helpers.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

it('searches localized choices by Polish spelling, whitespace and zone identifier', () => {
  const zones = salonTimeZones('pl').map(({ label, timeZone }) => ({ label, value: timeZone }));
  for (const query of ['  wLoCHy   (roME) ', 'EUROPE/rome']) {
    expect(matching(zones, query).map((z) => z.value)).toEqual(['Europe/Rome']);
  }
  const currencies = ['PLN', 'EUR'].map((value) => ({ value, label: currencyName(value, 'pl') }));
  expect(matching(currencies, 'ZLOTY')).toEqual([currencies[0]]);
  expect(matching(zones, ' \t ')).toBe(zones);
});

it.each(['', '  ', 'Etc/Unknown', '__proto__', 'constructor'])(
  'defaults both country and currency for %j',
  (zone) => {
    expect(salonZoneOf(zone)).toBe('Europe/Warsaw');
    expect(currencyForTimeZone(zone)).toBe('PLN');
  },
);

it.each([
  ['Europe/Warsaw', ' 00001 ', '00-001'],
  ['Europe/Warsaw', '00 001', null],
  ['Europe/Warsaw', '00-00A', null],
  ['Europe/London', ' SW1A 1AA ', 'SW1A 1AA'],
  ['Europe/London', 'ab', null],
  ['Europe/London', 'abc', 'abc'],
  ['Europe/London', '123456789012', '123456789012'],
  ['Europe/London', '1234567890123', null],
] as const)('validates %s postal code %j', (zone, typed, expected) => {
  const market = zone === warsaw.timezone ? warsaw : { ...prague, timezone: zone };
  expect(normalizePostalCode(typed, market.postalCodePattern)).toBe(expected);
  const form = {
    ...emptyNewSalon(market),
    orgName: 'Salon',
    addressLine: 'Main Street',
    city: 'City',
    postalCode: typed,
  };
  expect(newSalonBodies(form, 'pl')).toMatchObject(
    expected === null ? { problem: 'postalCode' } : { location: { postalCode: expected } },
  );
});

it('restores every field when reopening the form in the same session', () => {
  const initial = emptyNewSalon(warsaw);
  const edited = {
    ...initial,
    orgName: 'Firma',
    locationName: 'Salon',
    addressLine: 'Rynek 1',
    city: 'Praga',
    postalCode: '110 00',
    currency: 'EUR',
    country: 'DE',
  };
  const key = 'newSalon.form';
  const first = writeDraft(new Map(), key, initial, edited);
  const next = writeDraft(first, key, initial, (current) => withTimeZone(current, 'Europe/Prague'));
  expect(readDraft(next.get(key), emptyNewSalon(prague))).toEqual({
    ...edited,
    timezone: 'Europe/Prague',
  });
});
