import { afterEach, describe, expect, it } from 'vitest';
import {
  cityLine,
  clockText,
  hourText,
  intlLocale,
  phoneExample,
  showFor,
  typedClock,
  US_STATES,
  usTimeZone,
  weekOrder,
} from '../src/american';
import { parseContact, type Calendar, type Location, type WorkingHours } from '../src/api';
import { deadlineExample } from '../src/bookingRules';
import {
  CURRENCIES,
  countryName,
  currencyForTimeZone,
  phoneCountry,
  salonTimeZones,
  salonZoneOf,
} from '../src/country';
import {
  addDays,
  calendarDate,
  dateRange,
  dayTitle,
  formatPrice,
  timeIn,
  timeOffText,
  weekRows,
} from '../src/day';
import { monthWeeks as loadWeeks } from '../src/calendarLoad';
import { parseClock } from '../src/happyHours';
import { DICTIONARIES } from '../src/i18n';
import { currencySign } from '../src/money';
import { emptyNewSalon, newSalonBodies, withCountry, withState } from '../src/newSalon';
import { parseTime, readTime } from '../src/newVisit';
import { dialForTimeZone, displayPhone, normalizePhone, usPhone } from '../src/phone';
import { addressQueries } from '../src/placeQueries';
import { monthWeeks, periodDate } from '../src/reportCalendar';
import { salonChanges, salonForm } from '../src/salon';
import { shortDate } from '../src/settleWindow';
import { weekStart, weekSummary } from '../src/week';

const NY = 'America/New_York';
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');
afterEach(() => showFor('Europe/Warsaw', 'pl'));

describe('time zones of the USA', () => {
  it('maps every other American zone to the nearest one a salon can choose', () => {
    expect(
      [
        'America/Detroit',
        'America/Indiana/Indianapolis',
        'America/Indiana/Knox',
        'America/Indiana/Tell_City',
        'America/Kentucky/Louisville',
        'America/Boise',
        'America/North_Dakota/Center',
        'America/Juneau',
        'America/Adak',
        'America/Phoenix',
      ].map(usTimeZone),
    ).toEqual([
      NY,
      NY,
      'America/Chicago',
      'America/Chicago',
      NY,
      'America/Denver',
      'America/Chicago',
      'America/Anchorage',
      'Pacific/Honolulu',
      'America/Phoenix',
    ]);
    for (const zone of ['Europe/Warsaw', 'America/Toronto', 'America/Mexico_City', '', undefined])
      expect(usTimeZone(zone)).toBeUndefined();
  });

  it('lists 50 states and DC with a zone for each', () => {
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(51);
    expect(US_STATES.every((s) => usTimeZone(s.timeZone) === s.timeZone)).toBe(true);
  });
});

describe('a salon in the USA', () => {
  it('reads times with AM and PM in English and Spanish only', () => {
    showFor(NY, 'en');
    expect(plain(clockText('09:00–18:30'))).toBe('9:00 AM–6:30 PM');
    expect(plain(clockText('00:00, 12:05, 24:00'))).toBe('12:00 AM, 12:05 PM, 12:00 AM');
    expect(plain(hourText(15, '15'))).toBe('3 PM');
    showFor(NY, 'es');
    expect(plain(clockText('15:30'))).toBe('3:30 p. m.');
    showFor(NY, 'ru');
    expect(clockText('15:30')).toBe('15:30');
    showFor('Europe/Warsaw', 'en');
    expect(clockText('09:00–18:30')).toBe('09:00–18:30');
    expect(hourText(15, '15')).toBe('15');
  });

  it('keeps the value of a moment in 24 hours, with and without summer time', () => {
    showFor(NY, 'en');
    expect(timeIn('2027-01-05T20:30:00Z', NY)).toBe('15:30');
    expect(timeIn('2027-07-05T19:30:00Z', NY)).toBe('15:30');
    for (const month of ['01', '07']) {
      expect(timeIn(`2027-${month}-05T22:30:00Z`, 'America/Phoenix')).toBe('15:30');
      expect(timeIn(`2027-${month}-06T01:30:00Z`, 'Pacific/Honolulu')).toBe('15:30');
    }
  });

  it('understands typed times and refuses an hour without AM or PM', () => {
    showFor('America/Phoenix', 'en');
    for (const text of ['3:30 PM', '3:30pm', '3.30 p', '330 pm', '15:30', '3:30 p. m.'])
      expect(readTime(text)).toBe('15:30');
    expect(readTime('12:00 am')).toBe('00:00');
    expect(readTime('12 PM')).toBe('12:00');
    expect(readTime('3:30')).toBeNull();
    expect(parseClock('12:00 AM')).toBe('24:00');
    expect(parseClock('12:00 AM', 'start')).toBe('00:00');
    // A value of the app itself is never read as typed.
    expect(parseTime('03:30')).toBe('03:30');
    showFor('Europe/Warsaw', 'en');
    expect(readTime('3:30')).toBe('03:30');
    expect(typedClock('3:30 PM')).toBe('3:30 PM');
  });

  it('writes dates and money the American way', () => {
    showFor(NY, 'en');
    expect(intlLocale('en')).toBe('en-US');
    expect(intlLocale('pl')).toBe('pl-PL');
    expect(dayTitle('2027-01-05', 'en')).toBe('Tuesday, January 5');
    expect(calendarDate('2027-01-05', 'en')).toBe('01/05');
    expect(shortDate('2027-01-05')).toBe('01/05');
    expect(dateRange('2027-01-11', '2027-01-15', 'en')).toBe('January 11–15');
    expect(dateRange('2027-01-30', '2027-02-02', 'en')).toBe('January 30 – February 2');
    expect(periodDate('2026-12-01', null, '2027-01-05', 'en')).toBe('December 1, 2026');
    expect(formatPrice(2000, 'USD', 'en')).toBe('$20.00');
    expect(currencySign('USD')).toBe('$');
    expect(
      plain(timeOffText({ start: '2027-01-05T10:00', end: '2027-01-05T14:00' }, 'en')),
    ).toMatch(/^Tue, Jan 5 10:00 AM–2:00 PM$/);
    expect(plain(deadlineExample(120, DICTIONARIES.en.settings.rules, 'en'))).toMatch(
      /3:00 PM.*1:00 PM/,
    );
  });

  it('starts the week on Sunday in every language', () => {
    for (const locale of ['en', 'ru'] as const) {
      showFor('Pacific/Honolulu', locale);
      expect(weekOrder()).toEqual([7, 1, 2, 3, 4, 5, 6]);
      // 2027-01-03 is a Sunday.
      expect(weekStart('2027-01-03')).toBe('2027-01-03');
      expect(weekStart('2027-01-09')).toBe('2027-01-03');
      expect(monthWeeks('2027-01-01')).toEqual(loadWeeks('2027-01-01'));
      expect(monthWeeks('2027-01-01')[0]).toBe('2026-12-27');
      const hours = { weekly: [{ weekday: 7, intervals: [{ start: '10:00', end: '16:00' }] }] };
      expect(weekRows(hours as WorkingHours, locale)[0]).toMatchObject({ weekday: 7 });
    }
    const calendar = {
      location: { timezone: 'Pacific/Honolulu' },
      staff: [],
      appointments: [
        {
          date: '2027-01-03',
          time: '15:30',
          status: 'confirmed',
          start: '2027-01-04T01:30:00Z',
          end: '2027-01-04T02:30:00Z',
        },
      ],
    } as unknown as Calendar;
    showFor('Pacific/Honolulu', 'en');
    const days = weekSummary(calendar, '2027-01-03');
    expect(days.map((d) => d.date)).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((i) => addDays('2027-01-03', i)),
    );
    expect(plain(days[0]!.span!)).toBe('3:30 PM–4:30 PM');
  });
});

describe('phones', () => {
  it('reads ten digits as an American number only in the USA', () => {
    expect(dialForTimeZone('America/Detroit')).toBe('1');
    expect(normalizePhone('(212) 555-0123', '1')).toBe('+12125550123');
    expect(normalizePhone('1 212 555 0123', '1')).toBe('+12125550123');
    expect(normalizePhone('212.555.0123', '1')).toBe('+12125550123');
    expect(normalizePhone('555-0123', '1')).toBe('5550123');
    expect(displayPhone('+12125550123')).toBe('+1 212-555-0123');
    expect(usPhone('+48600100200')).toBe('+48600100200');
    showFor(NY, 'ru');
    expect(parseContact('(212) 555-0123')).toEqual({ phone: '+12125550123' });
    expect(parseContact('600 100 200')).toBeNull();
    expect(phoneExample('e.g. +48 600 100 200.')).toBe('e.g. (212) 555-0123.');
    showFor('Europe/Warsaw', 'en');
    expect(parseContact('600 100 200')).toEqual({ phone: '+48600100200' });
    expect(parseContact('2125550123')).toBeNull();
    expect(phoneExample('e.g. +48 600 100 200.')).toBe('e.g. +48 600 100 200.');
  });
});

describe('country, state and address', () => {
  const us = {
    country: 'US',
    name: 'United States',
    timezone: NY,
    currency: 'USD',
    postalCodePattern: '^[0-9]{5}(-[0-9]{4})?$',
  } as unknown as Parameters<typeof withCountry>[1];
  const pl = {
    country: 'PL',
    name: 'Poland',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
  } as unknown as typeof us;

  it('offers American zones only to a salon in the USA', () => {
    expect(salonTimeZones('en', undefined, 'US')).toHaveLength(7);
    expect(salonTimeZones('en').some((z) => usTimeZone(z.timeZone))).toBe(false);
    expect(salonZoneOf('America/Boise')).toBe('America/Denver');
    expect(phoneCountry('America/Detroit')).toBe('US');
    expect(currencyForTimeZone(NY)).toBe('USD');
    expect(CURRENCIES).toContain('USD');
    expect(countryName('US', 'pl')).toBe('Stany Zjednoczone');
  });

  it('needs a state for a new salon, and the state suggests the zone', () => {
    const form = {
      ...emptyNewSalon(us),
      orgName: 'Cuts',
      addressLine: '123 Main St',
      city: 'Austin',
      postalCode: '78701',
    };
    expect(newSalonBodies(form, 'en')).toEqual({ problem: 'state' });
    const texas = withState(form, 'TX');
    expect(texas.timezone).toBe('America/Chicago');
    expect(newSalonBodies(texas, 'en')).toMatchObject({
      location: { state: 'TX', postalCode: '78701', timezone: 'America/Chicago' },
    });
    const polish = { ...withCountry(texas, pl), postalCode: '01-233' };
    expect(polish.state).toBe('');
    const body = newSalonBodies(polish, 'pl');
    expect('location' in body && 'state' in body.location).toBe(false);
  });

  it('changes the state only for the USA and clears it elsewhere', () => {
    const saved = {
      name: 'Cuts',
      addressLine: '123 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      timezone: 'America/Chicago',
      currency: 'USD',
      minLeadMinutes: 0,
      bookingHorizonDays: 60,
      clientCancelDeadlineMinutes: 0,
      slotStepMinutes: 15,
      phone: null,
      latitude: null,
      longitude: null,
    } as unknown as Location;
    const form = salonForm(saved);
    expect(salonChanges(saved, form)).toEqual({ changes: {} });
    expect(salonChanges(saved, { ...form, state: 'OK' })).toEqual({ changes: { state: 'OK' } });
    expect(salonChanges(saved, { ...form, state: '' })).toEqual({ problem: 'state' });
    expect(salonChanges(saved, { ...form, country: 'PL' })).toEqual({
      changes: { country: 'PL', state: null },
    });
  });

  it('writes the address in the order of the country', () => {
    expect(cityLine({ city: 'Austin', postalCode: '78701', state: 'TX' })).toBe('Austin, TX 78701');
    expect(cityLine({ city: 'Warszawa', postalCode: '01-233', state: null })).toBe(
      '01-233 Warszawa',
    );
    expect(
      addressQueries({
        addressLine: '123 Main St',
        city: 'Austin',
        postalCode: '78701',
        state: 'TX',
        country: 'US',
      }),
    ).toEqual(['123 Main St, Austin, TX 78701, US']);
  });
});

it('leaves Warsaw as it was', () => {
  showFor('Europe/Warsaw', 'en');
  expect(weekStart('2027-01-03')).toBe('2026-12-28');
  expect(weekOrder()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(intlLocale('en')).toBe('en-GB');
  expect(intlLocale('es')).toBe('es-ES');
  expect(dateRange('2027-01-11', '2027-01-15', 'en')).toBe('11–15 January');
  expect(shortDate('2027-01-05')).toBe('05.01');
  expect(periodDate('2026-12-01', null, '2027-01-05', 'pl')).toBe('1 grudnia 2026');
});
