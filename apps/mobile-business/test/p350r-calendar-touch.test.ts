import { expect, it } from 'vitest';
import { freeRanges, gridEditRange, placeSlot, slotAbove } from '../src/calendarTouch';

it.each([5, 10, 15, 30])(
  'switches the held end across a shift boundary at half a %i-minute step',
  (step) => {
    const shifts = [
      { start: 600, end: 720 },
      { start: 720, end: 840 },
    ];
    // At noon the held block ends in the morning, while a tap starts the afternoon.
    expect(slotAbove(shifts, 720, step)).toEqual({ start: 660, end: 720 });
    expect(placeSlot(shifts, 720, step)).toEqual({ start: 720, end: 780 });
    expect(slotAbove(shifts, 720 + step / 2 - 0.01, step)).toEqual({ start: 660, end: 720 });
    expect(slotAbove(shifts, 720 + step / 2, step)).toEqual({ start: 720, end: 780 });
  },
);

it('prefers the earlier end on a tie over a busy interval', () => {
  const gaps = freeRanges([{ start: 540, end: 900 }], [{ start: 660, end: 705 }], 15);
  // The last morning step ends at 660 and the first afternoon step at 720.
  expect(slotAbove(gaps, 690, 15)).toEqual({ start: 600, end: 660 });
  expect(slotAbove(gaps, 705, 15)).toEqual({ start: 705, end: 765 });
});

it('fits touches outside New Year’s Eve into the last complete step before midnight', () => {
  const gaps = freeRanges([{ start: 1380, end: 1440 }], [{ start: 1380, end: 1424 }], 15);
  const last = slotAbove(gaps, 1441, 15);
  expect(last).toEqual({ start: 1425, end: 1440 });
  expect(gridEditRange('2023-12-31', 'Europe/Warsaw', last!, null, 15)).toEqual({
    start: '2023-12-31T23:45:00+01:00',
    end: '2024-01-01T00:00:00+01:00',
  });
});

it('offers no slot when both day edges have less than one free step', () => {
  const gaps = freeRanges([{ start: 0, end: 1440 }], [{ start: 14, end: 1426 }], 15);
  expect(slotAbove(gaps, -1, 15)).toBeNull();
  expect(placeSlot(gaps, 1441, 15)).toBeNull();
});
