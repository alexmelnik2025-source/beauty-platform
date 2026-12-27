import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { layoutLanes, type GridItem } from '../src/calendarTouch';

const visit = {} as Calendar['appointments'][number];
const row = (kind: 'visit' | 'block' | 'busy', id: string, start: number, end: number) =>
  ({ id, kind, start, end, visit: kind === 'visit' ? visit : undefined }) as GridItem;
function lanes(...items: GridItem[]) {
  const order = items.map((item) => item.id);
  const result = layoutLanes(items);
  expect(items.map((item) => item.id)).toEqual(order);
  expect(result.size).toBe(items.length);
  return Object.fromEntries(
    items.map((item) => [item.id, result.get(item)!.index + '/' + result.get(item)!.count]),
  );
}

it('keeps the full width without an overlap, also at touching edges', () => {
  expect(layoutLanes([]).size).toBe(0);
  expect(
    lanes(row('visit', 'c', 720, 780), row('block', 'b', 660, 720), row('visit', 'a', 600, 660)),
  ).toEqual({ a: '0/1', b: '0/1', c: '0/1' });
});

it('puts blocked time to the left of the visits under it', () => {
  expect(
    lanes(
      row('visit', 'early', 750, 810),
      row('visit', 'late', 990, 1050),
      row('block', 'block', 780, 1080),
      row('visit', 'after', 1080, 1110),
    ),
  ).toEqual({ early: '1/2', late: '1/2', block: '0/2', after: '0/1' });
  expect(lanes(row('visit', 'v', 600, 660), row('busy', 'off', 630, 720))).toEqual({
    v: '1/2',
    off: '0/2',
  });
});

it('gives three overlapping items equal lanes', () => {
  expect(
    lanes(row('visit', 'a', 600, 700), row('visit', 'b', 610, 700), row('block', 'c', 620, 700)),
  ).toEqual({ a: '1/3', b: '2/3', c: '0/3' });
});

it('reuses a lane in a chain whose ends do not touch', () => {
  expect(
    lanes(row('visit', 'a', 600, 660), row('visit', 'b', 630, 720), row('visit', 'c', 690, 750)),
  ).toEqual({ a: '0/2', b: '1/2', c: '0/2' });
});

it('keeps the cleanup time in the lane of its visit', () => {
  const cleanup = row('busy', 'a-buffer', 660, 675);
  expect(lanes(row('visit', 'a', 600, 660), cleanup)).toEqual({ a: '0/1', 'a-buffer': '0/1' });
  expect(
    lanes(
      row('visit', 'b', 600, 655),
      row('visit', 'a', 610, 660),
      cleanup,
      row('block', 'x', 590, 700),
    ),
  ).toEqual({ b: '1/3', a: '2/3', 'a-buffer': '2/3', x: '0/3' });
  // After midnight only the cleanup time of yesterday's visit is left.
  expect(lanes(cleanup, row('block', 'x', 650, 700))).toEqual({ 'a-buffer': '1/2', x: '0/2' });
});
