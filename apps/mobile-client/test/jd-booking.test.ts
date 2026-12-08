import { expect, it } from 'vitest';
import type { Slot } from '../src/api';
import { dayParts } from '../src/booking';

it('groups a full day in order and reads each slot time once', () => {
  let reads = 0;
  const slots = Array.from({ length: 288 }, (_, index) => {
    const minutes = index * 5;
    const time = [Math.floor(minutes / 60), minutes % 60]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
    return {
      get time() {
        reads++;
        return time;
      },
    } as Slot;
  });
  const groups = dayParts(slots);
  expect(reads).toBe(slots.length);
  expect(groups.map(({ part, slots }) => [part, slots.length])).toEqual([
    ['morning', 144],
    ['afternoon', 72],
    ['evening', 72],
  ]);
  expect(groups.flatMap((group) => group.slots)).toEqual(slots);
});
