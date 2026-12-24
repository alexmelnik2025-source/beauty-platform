import { expect, it } from '@jest/globals';
import type { Calendar, ServiceList } from '../src/api';
import { dayWindows, overview, summaryAppointments } from '../src/dayOverview';
import { monthStart, weekStart } from '../src/week';

const date = '2026-12-11';
const visit = {
  date,
  status: 'completed',
  priceGrosze: 1000,
  discountGrosze: 200,
  staff: { id: 'a' },
  customer: { id: 'c' },
  start: date + 'T10:00:00Z',
  end: date + 'T10:30:00Z',
  blockedUntil: date + 'T10:40:00Z',
  service: { name: 'A' },
};
const visits = [
  visit,
  { ...visit, status: 'confirmed', staff: { id: 'b' } },
  { ...visit, status: 'cancelled' },
] as Calendar['appointments'];
it('counts booked visits and distinct clients and scopes visible money', () => {
  expect(overview(visits, date, true)).toEqual({
    visits: 2,
    clients: 1,
    arrived: 1,
    expected: 2000,
    earned: 800,
  });
  expect(overview(visits, date, true, 'a').expected).toBe(1000);
  expect(overview(visits, date, false).earned).toBeNull();
  expect(overview(visits, date, true, null).expected).toBeNull();
});
it('counts remaining gaps per working specialist after visits, cleanup and salon blocks', () => {
  const cal = {
    location: { timezone: 'UTC' },
    appointments: visits,
    staff: [{ id: 'a', days: [{ date, intervals: [{ start: '09:00', end: '13:00' }] }] }],
    blocks: [{ start: date + 'T11:00:00Z', end: date + 'T12:00:00Z' }],
  } as unknown as Calendar;
  const services = [{ durationMinutes: 30, active: true, staffIds: ['a'] }] as ServiceList;
  expect(
    dayWindows(cal, services, date, 'a', new Date(date + 'T09:15:00Z')).map((w) => [
      w.start,
      w.end,
    ]),
  ).toEqual([
    [555, 600],
    [720, 780],
  ]);
});

it('keeps the picker anchored through year boundaries and leap days', () => {
  expect(monthStart('2026-12-31', 1)).toBe('2027-01-01');
  expect(monthStart('2027-01-21', -1)).toBe('2026-12-01');
  expect(monthStart('2028-01-31', 1)).toBe('2028-02-01');
  expect(weekStart(monthStart('2028-02-29'))).toBe('2028-01-31');
});
it('does not count holds or expired visits and hides redacted prices', () => {
  const day = [
    { ...visit, status: 'held' },
    { ...visit, status: 'expired' },
    { ...visit, date: '2027-01-01' },
    { ...visit, status: 'confirmed', paidAt: visit.end, priceGrosze: null },
  ] as Calendar['appointments'];
  expect(overview(day, date, true)).toEqual({
    visits: 1,
    clients: 1,
    arrived: 1,
    expected: null,
    earned: null,
  });
});
it('uses the salon clock, excludes time off and ignores disabled and unassigned services', () => {
  const cal = {
    location: { timezone: 'Europe/Warsaw' },
    appointments: [],
    staff: [{ id: 'a', days: [{ date, intervals: [{ start: '08:00', end: '13:00' }] }] }],
    timeOff: [{ staffId: 'a', start: date + 'T10:00:00Z', end: date + 'T10:45:00Z' }],
  } as unknown as Calendar;
  const services = [
    { durationMinutes: 60, active: true, staffIds: ['a'] },
    { durationMinutes: 5, active: false, staffIds: ['a'] },
    { durationMinutes: 5, active: true, staffIds: ['b'] },
  ] as ServiceList;
  const gaps = dayWindows(cal, services, date, null, new Date(date + 'T09:00:01Z'));
  expect(gaps).toMatchObject([{ start: 705, end: 780, staffId: 'a' }]);
  expect(dayWindows(cal, services, date, null, new Date('2026-12-12T00:00:00Z'))).toEqual([]);
});

it('keeps colleagues out of personal counts even with wider calendar access', () => {
  const personal = summaryAppointments(visits, 'a');
  expect(overview(personal, date, true, 'a')).toEqual({
    visits: 1,
    clients: 1,
    arrived: 1,
    expected: 1000,
    earned: 800,
  });
  expect(summaryAppointments(visits, null)).toEqual([]);
  expect(overview(personal, date, false, 'a')).toMatchObject({ expected: null, earned: null });
});
