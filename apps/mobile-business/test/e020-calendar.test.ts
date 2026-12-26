import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { weekLoad } from '../src/calendarLoad';
import {
  gridEditRange,
  gridItems,
  resizeEnd,
  shiftStart,
  skippedMinutes,
} from '../src/calendarTouch';
import { addDays, todayIn } from '../src/day';

const timezone = 'America/New_York';
function calendar(date: string, start: string, end: string) {
  return {
    location: { timezone },
    staff: [{ id: 'a', days: [{ date, intervals: [{ start: '00:00', end: '04:00' }] }] }],
    appointments: [
      {
        id: 'v',
        date,
        start,
        end,
        blockedUntil: end,
        staff: { id: 'a' },
        service: { name: 'Cut' },
        status: 'confirmed',
      },
    ],
    blocks: [],
    timeOff: [],
  } as unknown as Calendar;
}

it('does not restore the missing hour as historical work after midnight', () => {
  const date = '2027-03-14';
  const data = calendar(date, '2027-03-14T06:30:00Z', '2027-03-14T07:30:00Z');
  const day = weekLoad(data, date, '2027-03-15')[0]!;
  expect(day.percent).toBe(33);
  expect(day.hours[2]).toEqual({ working: 0, busy: 0 });
});

it('keeps the second occurrence busy in the single repeated grid row', () => {
  const date = '2027-11-07';
  const data = calendar(date, '2027-11-07T06:00:00Z', '2027-11-07T07:00:00Z');
  const day = weekLoad(data, date, date)[0]!;
  expect(day.percent).toBe(25);
  expect(day.hours[1]).toEqual({ working: 1, busy: 1 });
  expect(day.free).toEqual([
    { start: 0, end: 60 },
    { start: 120, end: 240 },
  ]);
});

it('keeps both halves of a New York night read-only even when Warsaw has changed dates', () => {
  const date = '2027-03-13';
  const data = calendar(date, '2027-03-14T04:00:00Z', '2027-03-14T06:00:00Z');
  expect(todayIn(timezone, new Date(data.appointments[0]!.start))).toBe(date);
  const items = (day: string) => gridItems(data, day, 'a', '', '');
  expect(items(date)).toMatchObject([{ start: 1380, end: 1440, whole: false }]);
  expect(items('2027-03-14')).toMatchObject([{ start: 0, end: 60, whole: false }]);
  expect(items('2027-03-15')).toEqual([]);
});

it.each([
  ['2027-03-14', '-04:00'],
  ['2027-11-07', '-05:00'],
] as const)('saves moves and resizes at local midnight on %s', (date, offset) => {
  const gap = skippedMinutes(date, timezone);
  const span = { start: 1380, end: 1410 };
  const moved = shiftStart(span, 1500);
  const resized = { ...span, end: resizeEnd(span, 100, 15) };
  expect(gridEditRange(date, timezone, moved, gap, 30)?.start).toBe(date + 'T23:30:00' + offset);
  expect(gridEditRange(date, timezone, resized, gap)?.end).toBe(
    addDays(date, 1) + 'T00:00:00' + offset,
  );
});

it.each([
  ['2027-03-14', '2027-03-14T05:00:00Z', '2027-03-15T04:00:00Z'],
  ['2027-11-07', '2027-11-07T04:00:00Z', '2027-11-08T05:00:00Z'],
])('closes the whole salon until the exclusive local midnight on %s', (date, start, end) => {
  const data = calendar(date, start, end);
  data.appointments = [];
  data.blocks = [{ id: 'break', staffId: null, start, end }] as Calendar['blocks'];
  expect(weekLoad(data, date, date)[0]).toMatchObject({ percent: 100, free: [] });
  expect(gridItems(data, addDays(date, 1), 'a', '', '')).toEqual([]);
});
