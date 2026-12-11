import { expect, it } from '@jest/globals';
import type { Calendar, ServiceList } from '../src/api';
import { dayWindows, overview } from '../src/dayOverview';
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
