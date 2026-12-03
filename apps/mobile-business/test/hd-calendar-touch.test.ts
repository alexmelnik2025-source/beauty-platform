import { expect, it } from 'vitest';
import { freeRanges, selectRange } from '../src/calendarTouch';

it.each([5, 10, 15, 30])('keeps a drag inside its original free interval at %i minutes', (step) => {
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
    expect(selectRange(gap.start, -1000, step, gap)).toEqual({
      start: gap.start,
      end: gap.start + step,
    });
    expect(selectRange(gap.start + step, 2000, step, gap)).toEqual({
      start: gap.start + step,
      end: gap.end,
    });
  }
});
