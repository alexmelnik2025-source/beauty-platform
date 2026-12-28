import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';
import { outsideHours } from '../src/outsideHours';
import { weekSummary } from '../src/week';

const zone = 'Europe/Warsaw';
const midnight = Date.parse('2026-10-24T22:00Z');
const date = '2026-10-25';
const weekly = [{ weekday: 7, intervals: [{ start: '00:00', end: '24:00' }] }];

it.each([
  { openingHours: weekly },
  { openingHours: weekly, todayHours: { date } },
  { openingHours: weekly, todayHours: { date, intervals: [{ start: '00:00' }] } },
  { todayHours: { date: '2026-10-24', intervals: [] } },
])('does not claim opening hours from incomplete data at salon midnight (%j)', (partial) => {
  const salon = { timezone: zone, ...partial } as PublicHours;
  expect(openStatus(salon, salonNow(midnight, zone))).toEqual({ kind: 'unknown' });
  expect(todayHoursText(salon, midnight)).toBe('');
});

it('uses the Sunday schedule at Warsaw midnight when Saturday hours are stale', () => {
  const salon = {
    timezone: zone,
    openingHours: weekly,
    todayHours: { date: '2026-10-24', intervals: [] },
  };
  expect(openStatus(salon, salonNow(midnight, zone))).toEqual({ kind: 'open', until: '24:00' });
  expect(todayHoursText(salon, midnight)).toBe('00:00–24:00');
});

function manualHours(day: string, timezone: string) {
  return outsideHours(
    true,
    {
      staff: [{ id: 'a', displayName: 'Anna', days: [{ date: day, intervals: [] }] }],
      timeOff: [],
    },
    'a',
    day,
    timezone,
    30,
  );
}

it('does not offer manual booking in an unsupported salon zone', () => {
  expect(manualHours(date, 'Unknown/Salon')).toBeNull();
});

it('rejects a matching clock time on the wrong date when Apia skipped a day', () => {
  expect(manualHours('2011-12-30', 'Pacific/Apia')?.start('00:00')).toBeNull();
});

it('orders both ends of visits by instant during the repeated Warsaw hour', () => {
  const visit = (time: string, end: string, offset: string) => ({
    id: time,
    date,
    time,
    start: date + 'T' + time + offset,
    end: date + 'T' + end + offset,
    status: 'confirmed',
  });
  const calendar = {
    location: { timezone: zone },
    staff: [],
    appointments: [visit('02:05', '02:55', '+01:00'), visit('02:45', '02:59', '+02:00')],
  } as unknown as Calendar;
  expect(weekSummary(calendar, '2026-10-19')[6]?.span).toBe('02:45–02:55');
});
