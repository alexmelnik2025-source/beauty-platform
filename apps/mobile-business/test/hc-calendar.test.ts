import { describe, expect, it } from 'vitest';
import {
  freeRanges,
  overlaps,
  resizeEnd,
  salonStep,
  selectRange,
  shiftStart,
} from '../src/calendarTouch';
describe('calendar gestures in salon minutes', () => {
  it.each([5, 10, 15, 30])('selects and resizes on a %i minute grid', (step) => {
    const free = { start: 540, end: 1080 };
    expect(salonStep(step)).toBe(step);
    expect(selectRange(600, 600, step, free)).toEqual({ start: 600, end: 660 });
    expect(selectRange(600, 600 + step + 1, step, free)).toEqual({ start: 600, end: 600 + step });
    expect(selectRange(600 + step, 600, step, free)).toEqual({ start: 600, end: 600 + step });
    expect(resizeEnd({ start: 600, end: 660 }, step - 1, step)).toBe(660 + step);
    expect(resizeEnd({ start: 600, end: 660 }, -600, step)).toBe(600 + step);
    expect(resizeEnd({ start: 600, end: 660 }, 1200, step)).toBe(1440);
  });
  it('preserves duration and the exclusive midnight boundary when moving', () => {
    expect(shiftStart({ start: 600, end: 665 }, 617)).toEqual({ start: 617, end: 682 });
    expect(shiftStart({ start: 600, end: 665 }, 1435)).toEqual({ start: 1375, end: 1440 });
  });
  it('stops selections at occupied time and shift boundaries in both directions', () => {
    const gaps = freeRanges(
      [
        { start: 540, end: 660 },
        { start: 720, end: 840 },
      ],
      [
        { start: 568, end: 600 },
        { start: 580, end: 615 },
        { start: 756, end: 767 },
      ],
      10,
    );
    expect(gaps).toEqual([
      { start: 540, end: 560 },
      { start: 620, end: 660 },
      { start: 720, end: 750 },
      { start: 770, end: 840 },
    ]);
    expect(selectRange(730, 900, 10, gaps[2]!)).toEqual({ start: 730, end: 750 });
    expect(selectRange(730, 500, 10, gaps[2]!)).toEqual({ start: 720, end: 730 });
    expect(overlaps({ start: 600, end: 630 }, { start: 630, end: 660 })).toBe(false);
    expect(overlaps({ start: 600, end: 631 }, { start: 630, end: 660 })).toBe(true);
  });
});
