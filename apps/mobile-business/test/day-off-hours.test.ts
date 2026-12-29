import { expect, it } from 'vitest';
import { gridHours, slotAbove } from '../src/calendarTouch';

const shift = { start: 600, end: 1080 };
const off = { kind: 'busy' as const, start: 0, end: 1440 };

it('a day off does not stretch the calendar to the whole day', () => {
  expect(gridHours([{ shifts: [shift], items: [off] }])).toEqual({ begin: 600, finish: 1080 });
  // Several days off: the first day from noon, the last one until the morning.
  for (const part of [
    { ...off, start: 720 },
    { ...off, end: 480 },
  ])
    expect(gridHours([{ shifts: [shift], items: [part] }])).toEqual({ begin: 600, finish: 1080 });
});
it('visits and short blocks outside the working hours stay visible', () => {
  const items = [
    { kind: 'visit' as const, start: 510, end: 555 },
    { kind: 'block' as const, start: 1080, end: 1150 },
  ];
  expect(gridHours([{ shifts: [shift], items }])).toEqual({ begin: 480, finish: 1200 });
  expect(gridHours([{ shifts: [], items: [{ ...items[0]!, end: 1440 }] }])?.finish).toBe(1440);
});
it('a day with nothing but a day off shows a usual day, an empty one nothing', () => {
  expect(gridHours([{ shifts: [], items: [off] }])).toEqual({ begin: 540, finish: 1080 });
  expect(gridHours([{ shifts: [], items: [] }])).toBeNull();
});
it('the held hour ends at the finger and stays in a free range', () => {
  const gaps = [
    { start: 600, end: 720 },
    { start: 780, end: 1080 },
  ];
  expect(slotAbove(gaps, 902, 15)).toEqual({ start: 840, end: 900 });
  expect(slotAbove(gaps, 610, 15)).toEqual({ start: 600, end: 660 });
  expect(slotAbove(gaps, 740, 5)).toEqual({ start: 660, end: 720 });
  expect(slotAbove(gaps, 790, 5)).toEqual({ start: 780, end: 840 });
  expect(slotAbove(gaps, 1300, 5)).toEqual({ start: 1020, end: 1080 });
  expect(slotAbove([{ start: 600, end: 630 }], 900, 5)).toEqual({ start: 600, end: 630 });
  expect(slotAbove([], 900, 5)).toBeNull();
});
