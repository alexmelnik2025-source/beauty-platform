import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { hourOffset } from '../src/calendarLoad';
import { freeRanges } from '../src/calendarTouch';

it('reuses the occupied intervals across split shifts without changing card order', () => {
  const starts = Array.from({ length: 10 }, (_, i) => 540 + i * 30).reverse();
  const items = starts.map((start) => ({ start, end: start + 15 }));
  const shifts = [
    { start: 540, end: 630 },
    { start: 735, end: 840 },
  ];
  expect(freeRanges(shifts, items, 15)).toEqual(
    [555, 585, 615, 735, 765, 795, 825].map((start) => ({ start, end: start + 15 })),
  );
  expect(items.map((item) => item.start)).toEqual(starts);
});

it.each([5, 10, 15, 30])(
  'keeps the same hour offset with a %i-minute booking step',
  (slotStepMinutes) => {
    const date = '2026-12-24';
    const staff = ['a', 'b'].map((id) => ({
      id,
      displayName: id,
      days: [{ date, intervals: [{ start: '09:00', end: '12:00' }] }],
    }));
    const calendar = {
      location: { timezone: 'Europe/Warsaw', slotStepMinutes },
      staff,
      appointments: [],
      blocks: [],
      timeOff: [],
    } as unknown as Calendar;
    for (const id of [null, 'a', 'b']) {
      expect(hourOffset(calendar, date, id, 10, 1)).toBe(72);
      expect(hourOffset(calendar, date, id, 10, 1.3)).toBe(60 * Math.max(2, 26 / slotStepMinutes));
    }
    expect(hourOffset({ ...calendar, staff: staff.slice(0, 1) }, date, null, 10, 1)).toBe(72);
  },
);
