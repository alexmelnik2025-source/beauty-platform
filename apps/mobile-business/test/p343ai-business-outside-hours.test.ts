import { expect, it } from 'vitest';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';
import { outsideHours } from '../src/outsideHours';

const timezone = 'Europe/Warsaw';
const date = '2027-01-17'; // Sunday
type Intervals = PublicHours['todayHours']['intervals'];

function bookingHours(intervals: Intervals) {
  const days = [
    { date, intervals },
    { date: '2027-01-18', intervals: [] },
  ];
  const staff = [{ id: 'a', displayName: 'Anna', days }];
  return outsideHours(true, { staff, timeOff: [] }, 'a', date, timezone, 45)!;
}

it('requires an override only once the visit runs past midnight into Monday off', () => {
  const hours = bookingHours([{ start: '20:00', end: '24:00' }]);
  expect(hours.start('23:15')).toBeNull();
  expect(hours.start('23:20')).toBe('2027-01-17T22:20:00.000Z');
});

it('recalculates shortcuts and manual booking eligibility when a day off becomes a short shift', () => {
  const off = bookingHours([]);
  expect(off).toMatchObject({ before: null, after: null });
  expect(off.start('10:00')).toBe('2027-01-17T09:00:00.000Z');

  const working = bookingHours([{ start: '10:00', end: '12:00' }]);
  expect(working).toMatchObject({ before: '09:15', after: '12:00' });
  expect(working.start('10:00')).toBeNull();
  expect(working.start('11:20')).toBe('2027-01-17T10:20:00.000Z');
});

it('updates both public status and displayed hours as Sunday hours change on a weekly day off', () => {
  const instant = Date.parse('2027-01-17T09:00:00Z');
  const now = salonNow(instant, timezone);
  const openingHours = [{ weekday: 2, intervals: [{ start: '09:00', end: '18:00' }] }];
  function publicView(intervals: Intervals) {
    const salon = { timezone, openingHours, todayHours: { date, intervals } };
    return { status: openStatus(salon, now), hours: todayHoursText(salon, instant) };
  }

  expect(publicView([{ start: '10:00', end: '12:00' }])).toEqual({
    status: { kind: 'open', until: '12:00' },
    hours: '10:00–12:00',
  });
  expect(publicView([{ start: '10:30', end: '13:00' }])).toEqual({
    status: { kind: 'opensToday', at: '10:30' },
    hours: '10:30–13:00',
  });
  expect(publicView([])).toEqual({
    status: { kind: 'opensLater', weekday: 2, inDays: 2, at: '09:00' },
    hours: '',
  });
});
