import { expect, it } from 'vitest';
import { freeRanges, placeSlot } from '../src/calendarTouch';

it.each([5, 10, 15, 30])(
  'keeps the hour block inside the nearest free interval at %i minutes',
  (step) => {
    const gaps = freeRanges(
      [
        { start: 540, end: 720 },
        { start: 750, end: 900 },
      ],
      [{ start: 607, end: 631 }],
      step,
    );
    expect(gaps).toEqual([
      { start: 540, end: Math.floor(607 / step) * step },
      { start: Math.ceil(631 / step) * step, end: 720 },
      { start: 750, end: 900 },
    ]);
    for (const gap of gaps) {
      const hour = Math.min(60, gap.end - gap.start);
      expect(placeSlot([gap], -1000, step)).toEqual({ start: gap.start, end: gap.start + hour });
      expect(placeSlot([gap], 2000, step)).toEqual({ start: gap.end - hour, end: gap.end });
      // Every start inside a range stays in that range, also when the next one is closer to its end.
      for (let start = gap.start; start < gap.end; start += step) {
        const from = Math.min(start, gap.end - hour);
        expect(placeSlot(gaps, start, step)).toEqual({ start: from, end: from + hour });
      }
    }
    const visit = { start: gaps[0]!.end, end: gaps[1]!.start };
    expect(placeSlot(gaps, visit.start, step)!.end).toBe(visit.start);
    expect(placeSlot(gaps, visit.end - step, step)!.start).toBe(visit.end);
  },
);

it('takes the shift that begins where the previous one ends', () => {
  const shifts = [
    { start: 540, end: 720 },
    { start: 720, end: 900 },
  ];
  expect(placeSlot(shifts, 720, 15)).toEqual({ start: 720, end: 780 });
  expect(placeSlot(shifts, 705, 15)).toEqual({ start: 660, end: 720 });
});
