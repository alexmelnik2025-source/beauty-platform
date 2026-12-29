import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { outsideHours } from '../src/outsideHours';
import { monthStart, weekStart, weekSummary } from '../src/week';

const warsaw = 'Europe/Warsaw';
const kathmandu = 'Asia/Kathmandu';

function hours(
  date: string,
  zone: string,
  minutes: number,
  ...intervals: { start: string; end: string }[]
) {
  const staff = [{ id: 'a', displayName: 'Anna', days: [{ date, intervals }] }];
  return outsideHours(true, { staff, timeOff: [] }, 'a', date, zone, minutes)!;
}

it('uses the last actual end when the spring gap moves the first shift past the second', () => {
  const day = hours(
    '2026-03-29',
    warsaw,
    15,
    { start: '01:00', end: '02:45' },
    { start: '03:00', end: '03:30' },
  );
  expect(day.start('03:30')).toBeNull();
  expect(day.after).toBe('03:45');
  expect(day.start(day.after!)).toBe('2026-03-29T01:45:00.000Z');
});

it('subtracts elapsed minutes across the spring gap and rejects skipped times', () => {
  const day = hours('2026-03-29', warsaw, 60, { start: '03:30', end: '17:00' });
  expect(day.before).toBe('01:30');
  expect(day.start('01:30')).toBe('2026-03-29T00:30:00.000Z');
  expect(day.start('02:15')).toBeNull();
});

it('does not offer a shortcut to the second occurrence of a repeated hour', () => {
  const day = hours('2026-10-25', warsaw, 60, { start: '03:30', end: '17:00' });
  expect(day.before).toBeNull();
  expect(day.start('02:30')).toBe('2026-10-25T00:30:00.000Z');
});

it('accepts salon midnight on the previous UTC date but never wraps shortcuts to another day', () => {
  const day = hours('2027-01-01', kathmandu, 30, { start: '00:30', end: '24:00' });
  expect(day.before).toBe('00:00');
  expect(day.start('0000')).toBe('2026-12-31T18:15:00.000Z');
  expect(day.start('23:30')).toBeNull();
  expect(day.after).toBeNull();
  expect(day.start('24:00')).toBeNull();
  expect(hours('2027-01-01', kathmandu, 35, { start: '00:30', end: '24:00' }).before).toBeNull();
});

it('includes the last Sunday of a New Year week and excludes the next local Monday', () => {
  const from = weekStart('2027-01-03');
  expect(from).toBe('2026-12-28');
  expect(monthStart('2026-12-31', 1)).toBe('2027-01-01');
  expect(monthStart('2027-01-01', -1)).toBe('2026-12-01');
  const calendar = {
    location: { timezone: kathmandu },
    staff: [],
    appointments: [
      {
        date: '2027-01-03',
        time: '23:30',
        start: '2027-01-03T17:45Z',
        end: '2027-01-03T18:15Z',
        status: 'confirmed',
        awaitingApproval: true,
      },
      {
        date: '2027-01-04',
        time: '00:00',
        start: '2027-01-03T18:15Z',
        end: '2027-01-03T19:15Z',
        status: 'confirmed',
      },
    ],
  } as unknown as Calendar;
  const week = weekSummary(calendar, from);
  expect(week.map((day) => day.visits)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  expect(week[6]).toMatchObject({ date: '2027-01-03', span: '23:30–00:00', waiting: 1 });
});
