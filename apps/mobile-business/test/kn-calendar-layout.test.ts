import { expect, it } from 'vitest';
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
