import { expect, it, vi } from 'vitest';
import type { StaffList, TimeBlock } from '../src/api';
import { blocksOfDay, blockRange } from '../src/blocks';
import { saveStaffOrder } from '../src/staffDrag';

const zone = 'Europe/Warsaw';
const date = '2027-03-28';
const block = {
  id: 'night',
  date: '2027-03-27',
  start: '2027-03-27T23:15:00Z',
  end: '2027-03-28T22:00:00Z',
  staffId: null,
  reason: null,
  seriesId: null,
  deleted: false,
} as TimeBlock;

it('uses salon instants even with a stale date and excludes the next midnight on a 23-hour day', () => {
  expect(blocksOfDay([block], [], '2027-03-27', zone)).toEqual([]);
  expect(blocksOfDay([block], [], date, zone)).toMatchObject([{ start: '00:15', end: '24:00' }]);
  expect(blocksOfDay([block], [], '2027-03-29', zone)).toEqual([]);
});

it('keeps valid breaks when another row has no end or a nonpositive duration', () => {
  const valid = { ...block, date };
  const rows = [
    valid,
    { ...valid, end: '' },
    { ...valid, end: valid.start },
    { ...valid, end: '2027-03-27T23:10Z' },
  ];
  expect(blocksOfDay(rows, [], date, zone)).toMatchObject([{ id: 'night' }]);
});

it.each([
  ['23:45', '24:15'],
  ['24:00', '25:00'],
  ['12:60', '14:00'],
])('rejects overflowing clock values %s–%s', (from, to) => {
  expect(blockRange(date, from, to, zone)).toBeNull();
});

const team = ['a', 'b'].map((id, sortOrder) => ({
  id,
  displayName: id,
  sortOrder,
  active: true,
})) as StaffList;
const saved = team.map((row) => ({ ...row, sortOrder: 1 - row.sortOrder }));

it('shares an overlapping move through recovery and allows a later retry', async () => {
  const show = vi.fn();
  const error = new Error('offline');
  const save = vi.fn(async () => {
    throw error;
  });
  const read = vi.fn(async () => team);
  const move = () => saveStaffOrder(team, 0, 1, show, save, read);
  const first = move();
  await Promise.resolve();
  const second = move();
  await Promise.all([expect(first).rejects.toBe(error), expect(second).rejects.toBe(error)]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(show).toHaveBeenCalledTimes(2);
  await move().catch(() => undefined);
  expect(save).toHaveBeenCalledTimes(2);
});

it.each([[], saved.slice(0, 1), [saved[0]!, saved[0]!]].map((rows) => ({ rows })))(
  'recovers incomplete reorder response %#',
  async ({ rows }) => {
    const show = vi.fn();
    const read = vi.fn(async () => saved);
    await saveStaffOrder(team, 0, 1, show, async () => rows, read);
    expect(read).toHaveBeenCalledOnce();
    expect(show).toHaveBeenLastCalledWith([...saved].reverse());
  },
);
