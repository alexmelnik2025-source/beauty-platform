import { expect, test } from '@jest/globals';
import type { Calendar } from '../src/api';
import { bestWindows, loadHours, monthWeeks, weekLoad } from '../src/calendarLoad';

const date = '2026-12-14';
const shift = { date, intervals: [{ start: '09:00', end: '11:00' }] };
const staff = ['a', 'b'].map((id) => ({ id, displayName: id, days: [shift] }));
const iso = (time: string) => date + 'T' + time + ':00+01:00';
const visit = (id: string, start = '09:00', end = '11:00') => ({
  id,
  date,
  staff: { id },
  status: 'confirmed',
  service: { name: 'Cut' },
  time: start,
  start: iso(start),
  end: iso(end),
});
function load(
  appointments: unknown[] = [],
  blocks: unknown[] = [],
  today = date,
  timeOff: unknown[] = [],
) {
  return weekLoad(
    {
      location: { timezone: 'Europe/Warsaw' },
      appointments,
      staff,
      blocks,
      timeOff,
    } as unknown as Calendar,
    date,
    today,
  );
}

test('empty shifts are free and days off have no capacity', () => {
  const days = load();
  expect(days[0]!.percent).toBe(0);
  expect(days[0]!.hours[9]).toEqual({ working: 2, busy: 0 });
  expect(days[0]!.hours[8]).toEqual({ working: 0, busy: 0 });
  expect(days[1]!.percent).toBeNull();
  expect(bestWindows(days, date, 570)).toEqual([{ date, start: 570, end: 660 }]);
  expect(bestWindows(days, date, 660)).toEqual([]);
});

test('a full day counts each person once despite overlapping blocks', () => {
  const block = { staffId: 'b', start: iso('08:15'), end: iso('11:30') };
  const day = load([visit('a')], [block, block])[0]!;
  expect(day.percent).toBe(100);
  expect(day.hours[10]).toEqual({ working: 2, busy: 2 });
  expect(day.free).toEqual([]);
});

test('staff absences, cleanup, half-hour visits and deleted blocks respect shift boundaries', () => {
  const absence = { staffId: 'a', start: iso('09:00'), end: iso('11:00') };
  const day = load(
    [{ ...visit('b', '09:15', '09:45'), blockedUntil: iso('10:00') }],
    [{ ...absence, staffId: null, deleted: true }],
    date,
    [absence],
  )[0]!;
  expect(day.hours[9]).toEqual({ working: 1, busy: 1 });
  expect(day.hours[10]).toEqual({ working: 1, busy: 0 });
  expect(day.percent).toBe(38);
});

test('past load uses visit time only, even when the salon was blocked', () => {
  const day = load(
    [
      { ...visit('b'), status: 'cancelled' },
      { ...visit('a', '09:00', '10:00'), status: 'completed', blockedUntil: iso('10:30') },
    ],
    [{ staffId: null, start: iso('09:00'), end: iso('11:00') }],
    '2026-12-15',
  )[0]!;
  expect(day.visits).toBe(1);
  expect(day.percent).toBe(25);
  expect(day.hours[10]!.busy).toBe(0);
});

test('month reads cover whole Monday weeks across a year boundary', () => {
  expect(monthWeeks('2027-01-01')).toEqual([
    '2026-12-28',
    '2027-01-04',
    '2027-01-11',
    '2027-01-18',
    '2027-01-25',
  ]);
  expect(monthWeeks('2026-03-01')).toHaveLength(6);
});

test('a visit outside historical shifts still contributes to the day', () => {
  const day = load([visit('a', '08:00', '10:00')], [], '2026-12-15')[0]!;
  expect(day.hours[8]).toEqual({ working: 1, busy: 1 });
  expect(day.percent).toBe(40);
});

test('a week with all staff away has no hour rows or free slots', () => {
  const days = load(
    [],
    [],
    date,
    staff.map(({ id }) => ({ staffId: id, start: iso('09:00'), end: iso('11:00') })),
  );
  expect(loadHours(days)).toEqual([]);
  expect(days.every((day) => day.percent === null)).toBe(true);
  expect(bestWindows(days, date, 0)).toEqual([]);
});

test('the map includes closed hours between shifts', () => {
  const days = load();
  days[1]!.hours[13] = { working: 1, busy: 0 };
  expect(loadHours(days)).toEqual([9, 10, 11, 12, 13]);
});
