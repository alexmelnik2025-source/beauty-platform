import { expect, it } from 'vitest';
import type { Calendar, TimeBlock } from '../src/api';
import {
  clock,
  freeRanges,
  gridEditRange,
  gridItems,
  placeSlot,
  resizeEnd,
  shiftStart,
  skippedMinutes,
} from '../src/calendarTouch';

const timezone = 'Europe/Warsaw';
function block(start: string, end: string): TimeBlock {
  return {
    id: 'break',
    locationId: 'salon',
    staffId: null,
    reason: 'Break',
    seriesId: null,
    start,
    end,
    date: start.slice(0, 10),
    time: start.slice(11, 16),
    version: 1,
    deleted: false,
    updatedAt: start,
  };
}
function project(date: string, start: string, end: string) {
  const calendar: Calendar = {
    from: date,
    to: date,
    location: { id: 'salon', name: 'Salon', currency: 'PLN', timezone, slotStepMinutes: 5 },
    staff: [],
    appointments: [],
    timeOff: [],
    blocks: [block(start, end)],
  };
  return gridItems(calendar, date, 'anna', 'Block', 'Absence').map((item) => [
    clock(item.start),
    clock(item.end),
    item.whole,
  ]);
}

it.each([5, 10, 15])(
  'keeps at least one %i-minute step for a resize from an off-grid start',
  (step) => {
    const span = { start: 601, end: 660 };
    expect(resizeEnd(span, -1000, step)).toBe(600 + 2 * step);
    expect(resizeEnd(span, 1000, step)).toBe(1440);
    expect(shiftStart(span, -100)).toEqual({ start: 0, end: 59 });
    expect(shiftStart(span, 1500)).toEqual({ start: 1381, end: 1440 });
  },
);

it.each([5, 10, 15, 30])('keeps a %i-minute step block inside the same day', (step) => {
  const day = [{ start: 0, end: 1440 }];
  for (const start of [-50, 0]) expect(placeSlot(day, start, step)).toEqual({ start: 0, end: 60 });
  for (const start of [1380, 1439, 1500])
    expect(placeSlot(day, start, step)).toEqual({ start: 1380, end: 1440 });
  const last = freeRanges(day, [{ start: 0, end: 1440 - step }], step);
  for (const start of [-50, 1440 - step, 1439, 1500])
    expect(placeSlot(last, start, step)).toEqual({ start: 1440 - step, end: 1440 });
});

it('treats local midnight as an exclusive end and clips an overnight block on both dates', () => {
  const first = '2027-01-01',
    next = '2027-01-02';
  const start = first + 'T23:45:00+01:00';
  const midnight = next + 'T00:00:00+01:00';
  const end = next + 'T00:10:00+01:00';
  expect(project(first, start, midnight)).toEqual([['23:45', '24:00', true]]);
  expect(project(next, start, midnight)).toEqual([]);
  expect(project(first, start, end)).toEqual([['23:45', '24:00', false]]);
  expect(project(next, start, end)).toEqual([['00:00', '00:10', false]]);
});

it('excludes the spring gap from free slots in Warsaw and preserves valid times after it', () => {
  const date = '2027-03-28';
  const gap = skippedMinutes(date, timezone);
  expect(gap).toEqual({ start: 120, end: 180 });
  expect(freeRanges([{ start: 90, end: 210 }], [gap!], 15)).toEqual([
    { start: 90, end: 120 },
    { start: 180, end: 210 },
  ]);
  const day = freeRanges([{ start: 0, end: 360 }], [gap!], 15);
  expect(placeSlot(day, 105, 15)).toEqual({ start: 60, end: 120 });
  expect(placeSlot(day, 135, 15)).toEqual({ start: 60, end: 120 });
  expect(placeSlot(day, 165, 15)).toEqual({ start: 180, end: 240 });
  expect(project(date, date + 'T01:45:00+01:00', date + 'T03:15:00+02:00')).toEqual([
    ['01:45', '03:15', false],
  ]);
  expect(project(date, date + 'T03:00:00+02:00', date + 'T03:15:00+02:00')).toEqual([
    ['03:00', '03:15', true],
  ]);
  expect(skippedMinutes('2027-03-27', timezone)).toBeNull();
});

it('projects both occupied portions of a rollback and keeps the second occurrence read-only on drag', () => {
  const date = '2027-10-31';
  expect(skippedMinutes(date, timezone)).toBeNull();
  expect(project(date, date + 'T02:45:00+02:00', date + 'T02:15:00+01:00')).toEqual([
    ['02:45', '03:00', false],
    ['02:00', '02:15', false],
  ]);
  expect(project(date, date + 'T02:05:00+02:00', date + 'T02:25:00+01:00')).toEqual([
    ['02:00', '03:00', false],
  ]);
  expect(project(date, date + 'T02:05:00+02:00', date + 'T02:15:00+02:00')).toEqual([
    ['02:05', '02:15', true],
  ]);
  expect(project(date, date + 'T02:05:00+01:00', date + 'T02:15:00+01:00')).toEqual([
    ['02:05', '02:15', false],
  ]);
});

it('saves the exclusive end at the spring jump and rejects normalized endpoints or a move of a different duration', () => {
  const date = '2027-03-28';
  const gap = skippedMinutes(date, timezone);
  expect(gridEditRange(date, timezone, { start: 105, end: 120 }, gap, 15)).toEqual({
    start: date + 'T01:45:00+01:00',
    end: date + 'T03:00:00+02:00',
  });
  expect(gridEditRange(date, timezone, { start: 120, end: 195 }, gap)).toBeNull();
  expect(gridEditRange(date, timezone, { start: 105, end: 150 }, gap)).toBeNull();
  expect(gridEditRange(date, timezone, { start: 105, end: 195 }, gap, 90)).toBeNull();
  expect(gridEditRange('2027-10-31', timezone, { start: 105, end: 195 }, null, 90)).toBeNull();
});
