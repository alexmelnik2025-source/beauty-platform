import { expect, it } from 'vitest';
import {
  currencyForTimeZone,
  regionForTimeZone,
  salonTimeZones,
  salonZoneOf,
} from '../src/country';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';

const timezone = 'Asia/Kathmandu';
const midnight = Date.parse('2026-12-31T18:15:00Z');
const salon = {
  timezone,
  todayHours: { date: '2026-12-31', intervals: [{ start: '22:00', end: '24:00' }] },
  openingHours: [{ weekday: 5, intervals: [{ start: '00:00', end: '01:30' }] }],
};

it('keeps an unlisted salon zone while using Polish defaults for registration', () => {
  expect(salonTimeZones('uk', timezone).filter((z) => z.timeZone === timezone)).toEqual([
    { timeZone: timezone, label: timezone },
  ]);
  expect(salonZoneOf(timezone)).toBe('Europe/Warsaw');
  expect(regionForTimeZone(timezone)).toBe('PL');
  expect(currencyForTimeZone(timezone)).toBe('PLN');
});

it('follows a split night shift into the new year at salon midnight (UTC+05:45)', () => {
  const status = (instant: number) => openStatus(salon, salonNow(instant, timezone));
  expect(status(midnight - 1)).toEqual({ kind: 'open', until: '24:00' });
  expect(status(midnight)).toEqual({ kind: 'open', until: '01:30' });
  expect(todayHoursText(salon, midnight)).toBe('00:00–01:30');
  expect(status(midnight + 90 * 60_000)).toEqual({
    kind: 'opensLater',
    weekday: 5,
    inDays: 7,
    at: '00:00',
  });
});

it('honours a holiday override even during the weekly night shift', () => {
  const holiday = { ...salon, todayHours: { date: '2027-01-01', intervals: [] } };
  expect(openStatus(holiday, salonNow(midnight, timezone))).toEqual({
    kind: 'opensLater',
    weekday: 5,
    inDays: 7,
    at: '00:00',
  });
  expect(todayHoursText(holiday, midnight)).toBe('');
});

it.each([
  { date: '2026-12-3', intervals: [] },
  { date: '2026-02-30', intervals: [] },
  { date: ['2027-01-01'], intervals: [] },
  { date: '2027-01-01', intervals: [{ start: ['00:00'], end: '01:30' }] },
])('does not infer night hours from malformed public hours %j', (todayHours) => {
  const broken = { ...salon, todayHours } as unknown as PublicHours;
  expect(openStatus(broken, salonNow(midnight, timezone))).toEqual({ kind: 'unknown' });
  expect(todayHoursText(broken, midnight)).toBe('');
});

it('ignores a non-text saved zone in a damaged salon response', () => {
  const invalid = 42 as unknown as string;
  expect(salonTimeZones('en', invalid)).toEqual(salonTimeZones('en'));
  expect(regionForTimeZone(invalid)).toBe('PL');
  expect(currencyForTimeZone(invalid)).toBe('PLN');
});
