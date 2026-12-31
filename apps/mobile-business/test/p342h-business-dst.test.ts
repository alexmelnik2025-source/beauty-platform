import { describe, expect, it, vi } from 'vitest';
import type { BusinessApi, Calendar, WorkingHours } from '../src/api';
import { blockRange, blocksOfDay } from '../src/blocks';
import { gridEditRange, gridItems, skippedMinutes } from '../src/calendarTouch';
import { staffOfDay, visitsOfDay } from '../src/day';
import { readDayReport } from '../src/dayReport';
import { scheduledBreak } from '../src/hours';
import { weekStart, weekSummary } from '../src/week';

const timezone = 'Europe/Warsaw';
const spring = '2027-03-28';
const autumn = '2027-10-31';
const staff = { id: 'a', displayName: 'Anna' };
const intervals = [{ start: '01:00', end: '05:00' }];
const hours: WorkingHours = { timezone, weekly: [{ weekday: 7, intervals }], overrides: [] };

function visit(id: string, date: string, start: string, end: string) {
  return {
    id,
    date,
    time: start.slice(0, 5),
    start: date + 'T' + start,
    end: date + 'T' + end,
    staff,
    status: 'confirmed',
  } as Calendar['appointments'][number];
}

const cases = [
  {
    date: spring,
    monday: '2027-03-22',
    next: '2027-03-29',
    duration: 23,
    appointments: [visit('jump', spring, '01:30:00+01:00', '03:30:00+02:00')],
    labels: [['jump', '01:30 GMT+1', '03:30 GMT+2']],
    span: '01:30–03:30',
    grid: [[90, 210]],
  },
  {
    date: autumn,
    monday: '2027-10-25',
    next: '2027-11-01',
    duration: 25,
    // Reverse input order; the earlier visit ends later on the wall clock.
    appointments: [
      visit('winter', autumn, '02:30:00+01:00', '02:45:00+01:00'),
      visit('summer', autumn, '02:30:00+02:00', '02:55:00+02:00'),
    ],
    labels: [
      ['summer', '02:30 GMT+2', '02:55 GMT+2'],
      ['winter', '02:30 GMT+1', '02:45 GMT+1'],
    ],
    span: '02:30–02:45',
    grid: [
      [150, 165],
      [150, 175],
    ],
  },
];

describe.each(cases)(
  'Warsaw on $date',
  ({ date, monday, next, duration, appointments, labels, span, grid }) => {
    const calendar: Calendar = {
      from: monday,
      to: date,
      location: { id: 'l', name: 'Salon', currency: 'PLN', timezone, slotStepMinutes: 5 },
      staff: [{ ...staff, days: [{ date, intervals }] }],
      timeOff: [],
      blocks: [],
      appointments,
    };
    it('shows each visit once in chronological order and keeps its occupied grid minutes', () => {
      expect(visitsOfDay(calendar, date).map(({ id, start, end }) => [id, start, end])).toEqual(
        labels,
      );
      const items = gridItems(calendar, date, staff.id, 'Block', 'Absence');
      expect(items.map((item) => item.id).sort()).toEqual(appointments.map((a) => a.id).sort());
      expect(items.map(({ start, end }) => [start, end]).sort((a, b) => a[1]! - b[1]!)).toEqual(
        grid,
      );
    });
    it('counts one Sunday shift and uses the last actual end in the week', () => {
      expect(weekStart(date)).toBe(monday);
      const week = weekSummary(calendar, monday);
      expect(week.map((day) => day.visits)).toEqual([0, 0, 0, 0, 0, 0, labels.length]);
      expect(week[6]).toMatchObject({ date, span, working: 1 });
      expect(staffOfDay(calendar, date, staff.id)).toEqual([
        { name: 'Anna', hours: '01:00–05:00' },
      ]);
      expect(scheduledBreak(hours, date, '01:30–03:30')).toEqual({
        ok: true,
        range: { start: date + 'T01:30', end: date + 'T03:30' },
      });
    });
    it('blocks exactly one local day up to the following midnight', () => {
      const range = blockRange(date, '00:00', '24:00', timezone)!;
      expect(Date.parse(range.end) - Date.parse(range.start)).toBe(duration * 3600000);
      const blocks = [
        {
          ...range,
          id: 'b',
          locationId: 'l',
          staffId: null,
          reason: null,
          seriesId: null,
          date,
          time: '00:00',
          version: 1,
          updatedAt: range.start,
          deleted: false,
        },
      ];
      expect(blocksOfDay(blocks, [], date, timezone)).toMatchObject([
        { start: '00:00', end: '24:00' },
      ]);
      expect(blocksOfDay(blocks, [], next, timezone)).toEqual([]);
    });
    it('requests the local Sunday report once and keeps distinct visit rows', async () => {
      const rows = appointments.map((a) => ({
        id: a.id,
        visitId: a.id,
        time: a.time,
        amountGrosze: 5000,
      }));
      const revenueGrosze = rows.length * 5000;
      const payments = [{ method: 'cash', amountGrosze: revenueGrosze }];
      const authed = vi
        .fn()
        .mockResolvedValue({
          date,
          revenueGrosze,
          payments,
          staff: [{ id: staff.id, name: staff.displayName, rows, revenueGrosze, payments }],
        });
      const report = await readDayReport(
        { authed } as unknown as BusinessApi,
        { orgId: 'o', locationId: 'l', currency: 'PLN', role: 'owner' },
        date,
      );
      expect(authed).toHaveBeenCalledExactlyOnceWith(
        'GET',
        '/v1/organizations/o/locations/l/reports/day-report?date=' + date,
      );
      expect(report.staff[0]?.rows?.map((row) => row.visitId).sort()).toEqual(
        labels.map((row) => row[0]).sort(),
      );
      expect(report.revenueGrosze).toBe(labels.length * 5000);
    });
  },
);

it('rejects a missing 02:30 in the spring schedule and grid even with a valid later end', () => {
  const gap = skippedMinutes(spring, timezone);
  expect(gap).toEqual({ start: 120, end: 180 });
  expect(gridEditRange(spring, timezone, { start: 150, end: 240 }, gap)).toBeNull();
  expect(scheduledBreak(hours, spring, '02:30–04:00')).toEqual({ ok: false, problem: 'invalid' });
});

it('starts a new autumn block at the first 02:30 and includes the rollback once', () => {
  expect(scheduledBreak(hours, autumn, '02:30–03:30')).toEqual({
    ok: true,
    range: { start: autumn + 'T02:30', end: autumn + 'T03:30' },
  });
  expect(blockRange(autumn, '02:30', '03:30', timezone)).toEqual({
    start: autumn + 'T02:30:00+02:00',
    end: autumn + 'T03:30:00+01:00',
  });
});
