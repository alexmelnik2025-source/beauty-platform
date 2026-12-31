import { expect, it, vi } from 'vitest';
import { ApiError, type StaffList } from '../src/api';
import { saveStaffOrder } from '../src/staffDrag';

const team = ['a', 'b', 'c'].map((id, sortOrder) => ({
  id,
  displayName: id,
  active: true,
  sortOrder,
})) as StaffList;

it('rolls back a rejected move even if a reread would match the preview', async () => {
  const show = vi.fn();
  const conflict = new ApiError(409, 'Conflict');
  const save = vi.fn().mockRejectedValue(conflict);
  const read = vi.fn(async () => team.map((row, i) => ({ ...row, sortOrder: (i + 1) % 3 })));

  await expect(saveStaffOrder(team, 2, 0, show, save, read)).rejects.toBe(conflict);
  expect(save).toHaveBeenCalledWith(['c', 'a', 'b']);
  expect(read).not.toHaveBeenCalled();
  expect(show.mock.calls).toEqual([[[team[2], team[0], team[1]]], [team]]);
});

it('rejects a response that repeats the moved specialist in place of another', async () => {
  const show = vi.fn();
  const save = async () => [team[2], team[0], team[2]] as StaffList;
  await expect(saveStaffOrder(team, 2, 0, show, save)).rejects.toThrow('Incomplete staff order');
  expect(show).toHaveBeenLastCalledWith(team);
});
