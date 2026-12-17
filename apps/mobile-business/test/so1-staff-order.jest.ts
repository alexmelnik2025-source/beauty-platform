import { it, expect, jest } from '@jest/globals';
import type { StaffList } from '../src/api';
import { saveStaffOrder } from '../src/staffDrag';

const team = ['a', 'b', 'c', 'd'].map((id, sortOrder) => ({
  id,
  sortOrder,
  active: id !== 'd',
})) as StaffList;
it('sends all IDs after moving across multiple rows and uses the returned order', async () => {
  const show = jest.fn<(rows: StaffList) => void>();
  const save = jest.fn(async (ids: string[]) =>
    team.map((row) => ({ ...row, sortOrder: ids.indexOf(row.id) })),
  );
  await saveStaffOrder(team, 0, 2, show, save);
  expect(save).toHaveBeenCalledWith(['b', 'c', 'a', 'd']);
  expect(show.mock.calls.map(([rows]) => rows.map((row) => row.id))).toEqual([
    ['b', 'c', 'a', 'd'],
    ['b', 'c', 'a', 'd'],
  ]);
  await saveStaffOrder(team, 2, 3, show, save);
  await saveStaffOrder(team, 1, 1, show, save);
  expect(save).toHaveBeenCalledTimes(1);
});
it('restores the original list and reports a failed save', async () => {
  const show = jest.fn();
  const error = new Error('offline');
  await expect(
    saveStaffOrder(team, 2, 0, show, async () => {
      throw error;
    }),
  ).rejects.toBe(error);
  expect(show).toHaveBeenNthCalledWith(1, [team[2], team[0], team[1], team[3]]);
  expect(show).toHaveBeenLastCalledWith(team);
});
