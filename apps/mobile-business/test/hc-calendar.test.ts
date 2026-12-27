import { describe, expect, it } from 'vitest';
import {
  freeRanges,
  overlaps,
  placeSlot,
  resizeEnd,
  salonStep,
  shiftStart,
} from '../src/calendarTouch';
describe('calendar gestures in salon minutes', () => {
  it.each([5, 10, 15, 30])('places and resizes on a %i minute grid', (step) => {
    const free = { start: 540, end: 1080 };
    expect(salonStep(step)).toBe(step);
    expect(placeSlot([free], 600, step)).toEqual({ start: 600, end: 660 });
    expect(placeSlot([free], 600 + step + 1, step)).toEqual({ start: 600 + step, end: 660 + step });
    expect(placeSlot([free], 600 - step, step)).toEqual({ start: 600 - step, end: 660 - step });
    // The nearest step wins on both sides of its middle.
    expect(placeSlot([free], 600 + step * 0.49, step)).toEqual({ start: 600, end: 660 });
    expect(placeSlot([free], 600 + step * 0.51, step)).toEqual({
      start: 600 + step,
      end: 660 + step,
    });
    expect(resizeEnd({ start: 600, end: 660 }, step - 1, step)).toBe(660 + step);
    expect(resizeEnd({ start: 600, end: 660 }, -600, step)).toBe(600 + step);
    expect(resizeEnd({ start: 600, end: 660 }, 1200, step)).toBe(1440);
  });
  it('preserves duration and the exclusive midnight boundary when moving', () => {
    expect(shiftStart({ start: 600, end: 665 }, 617)).toEqual({ start: 617, end: 682 });
    expect(shiftStart({ start: 600, end: 665 }, 1435)).toEqual({ start: 1375, end: 1440 });
  });
  it('keeps the block out of occupied time and shift boundaries in both directions', () => {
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
    // Ranges shorter than an hour give the block their own length.
    for (const [start, index] of [
      [0, 0],
      [550, 0],
      [570, 0],
      [600, 1],
      [650, 1],
      [670, 1],
      [710, 2],
      [740, 2],
    ] as const)
      expect(placeSlot(gaps, start, 10), String(start)).toEqual(gaps[index]);
    expect(placeSlot(gaps, 760, 10)).toEqual({ start: 770, end: 830 });
    expect(placeSlot(gaps, 775, 10)).toEqual({ start: 780, end: 840 });
    expect(placeSlot(gaps, 1440, 10)).toEqual({ start: 780, end: 840 });
    expect(overlaps({ start: 600, end: 630 }, { start: 630, end: 660 })).toBe(false);
    expect(overlaps({ start: 600, end: 631 }, { start: 630, end: 660 })).toBe(true);
  });
});
