import { expect, test } from '@jest/globals';
import type { Calendar } from '../src/api';
import { weekLoad, hourOffset } from '../src/calendarLoad';
import { weekStart } from '../src/week';
import { timeIn } from '../src/day';

const timezone = 'Europe/Warsaw';
function schedule(date: string, start: string, end: string, slots: [string, string][]) {
  return {
    location: { timezone, slotStepMinutes: 15 },
    staff: [{ id: 'a', displayName: 'Anna', days: [{ date, intervals: [{ start, end }] }] }],
    appointments: slots.map(([start, end], id) => ({
      id: String(id),
      date,
      start,
      end,
      time: timeIn(start, timezone),
      status: 'confirmed',
      staff: { id: 'a' },
      service: { name: 'Cut' },
    })),
    blocks: [],
    timeOff: [],
  } as unknown as Calendar;
}

test('the repeated Warsaw hour occupies one grid row and both visits stay on Sunday', () => {
  const date = '2026-10-25';
  const calendar = schedule(date, '01:00', '04:00', [
    ['2026-10-25T00:00:00Z', '2026-10-25T00:30:00Z'],
    ['2026-10-25T01:30:00Z', '2026-10-25T02:00:00Z'],
  ]);
  const week = weekLoad(calendar, weekStart(date), date);
  expect(week[6]).toMatchObject({
    date,
    visits: 2,
    percent: 33,
    free: [
      { start: 60, end: 120 },
      { start: 180, end: 240 },
    ],
  });
  expect(week[6]!.hours[2]).toEqual({ working: 1, busy: 1 });
  expect(hourOffset(calendar, date, 'a', 3, 1.3)).toBe(240);
});
test('a fully booked Friday belongs to the week starting in December', () => {
  const date = '2027-01-01';
  const at = (i: number) =>
    new Date(Date.parse(date + 'T07:00:00Z') + i * 15 * 60000).toISOString();
  const calendar = schedule(
    date,
    '08:00',
    '20:00',
    Array.from({ length: 48 }, (_, i) => [at(i), at(i + 1)]),
  );
  const week = weekLoad(calendar, weekStart(date), '2026-12-31');
  expect(week[0]!.date).toBe('2026-12-28');
  expect(week[4]).toMatchObject({
    date,
    visits: 48,
    working: 1,
    percent: 100,
    free: [],
    span: '08:00–20:00',
  });
  expect(week[4]!.hours.slice(8, 20)).toEqual(Array(12).fill({ working: 1, busy: 1 }));
  expect(week[6]!.date).toBe('2027-01-03');
});
