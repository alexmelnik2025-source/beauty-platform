import { expect, it } from 'vitest';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';

const midnight = Date.parse('2026-12-31T23:00Z');
const timezone = 'Europe/Warsaw';
const salon: PublicHours = {
  timezone,
  todayHours: { date: '2026-12-31', intervals: [] },
  openingHours: [{ weekday: 5, intervals: [{ start: '00:00', end: '01:00' }] }],
};

it('changes schedules only in the zone where the new year has started', () => {
  expect(openStatus(salon, salonNow(midnight, timezone))).toEqual({ kind: 'open', until: '01:00' });
  expect(openStatus(salon, salonNow(midnight, 'Europe/London'))).toEqual({
    kind: 'opensLater',
    weekday: 5,
    inDays: 1,
    at: '00:00',
  });
  expect(todayHoursText({ ...salon, timezone: 'Europe/London' }, midnight)).toBe('');
});

it.each([null, {}, { weekday: '5' }, { weekday: 8 }])(
  'does not infer a day off from a damaged weekly row %j',
  (row) => {
    const partial = { ...salon, openingHours: [row] } as unknown as PublicHours;
    expect(openStatus(partial, salonNow(midnight, timezone))).toEqual({ kind: 'unknown' });
    expect(todayHoursText(partial, midnight)).toBe('');
  },
);

it.each([
  ['2026-03-29T00:59Z', '02:15', '02:45', { kind: 'closed' }],
  ['2026-03-29T00:59Z', '02:15', '04:00', { kind: 'opensToday', at: '03:00' }],
  ['2026-10-25T00:55Z', '02:15', '02:45', { kind: 'opensToday', at: '02:15' }],
  ['2026-10-25T01:55Z', '02:15', '02:45', { kind: 'closed' }],
] as const)('uses real opening times at %s for %s to %s', (utc, start, end, expected) => {
  const todayHours = { date: utc.slice(0, 10), intervals: [{ start, end }] };
  expect(openStatus({ todayHours, openingHours: [] }, salonNow(Date.parse(utc), timezone))).toEqual(
    expected,
  );
});
