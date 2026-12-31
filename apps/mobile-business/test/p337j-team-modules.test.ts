import { expect, it, vi } from 'vitest';
import type { Invitation, MemberList, StaffList } from '../src/api';
import { dragWords, saveStaffOrder } from '../src/staffDrag';
import { canMoveSpecialist, teamOf } from '../src/team';

const team = ['a', 'b'].map((id, sortOrder) => ({
  id,
  displayName: id,
  active: true,
  sortOrder,
})) as StaffList;
const saved = team.map((row) => ({ ...row, sortOrder: 1 - row.sortOrder }));

it('keeps independent access and invitation rows when specialist profiles are incomplete', () => {
  const members = [{ role: 'owner', user: { id: 'u' } }] as MemberList;
  const invite = { id: 'i', status: 'pending', locationIds: ['l'] } as Invitation;
  const staff = [
    null,
    { active: true },
    { id: ' ', active: true, userId: 'u' },
    team[0],
  ] as StaffList;
  expect(teamOf(staff, members, [invite], 'l')).toEqual({
    specialists: [{ staff: team[0], state: 'none' }],
    managers: members,
    invitations: [invite],
  });
});

it('offers no move for an unknown activity group or a missing neighbour', () => {
  const partial = [{}, {}] as StaffList;
  expect(canMoveSpecialist(partial, 0, 1)).toBe(false);
  expect(canMoveSpecialist(partial, 0, -1)).toBe(false);
});

it('does not preview or write empty, single, unchanged or unidentifiable orders', async () => {
  expect(teamOf([], [], [], 'l')).toEqual({ specialists: [], managers: [], invitations: [] });
  const show = vi.fn();
  const save = vi.fn(async () => saved);
  await saveStaffOrder([], 0, 1, show, save);
  await saveStaffOrder(team.slice(0, 1), 0, 1, show, save);
  await saveStaffOrder(team, 1, 1, show, save);
  expect(save).not.toHaveBeenCalled();
  for (const extra of [null, { id: ' ' }, team[0]]) {
    await expect(saveStaffOrder([...team, extra] as StaffList, 0, 1, show, save)).rejects.toThrow();
  }
  expect(show).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('checks missing activity flags on both save and recovery before allowing a retry', async () => {
  const partial = saved.map(({ id, sortOrder }) => ({ id, sortOrder })) as StaffList;
  const show = vi.fn();
  const save = vi.fn().mockResolvedValueOnce(partial).mockResolvedValue(saved);
  const read = vi.fn(async () => partial);
  const move = () => saveStaffOrder(team, 0, 1, show, save, read);
  await Promise.all([expect(move()).rejects.toThrow(), expect(move()).rejects.toThrow()]);
  expect(save).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(show).toHaveBeenLastCalledWith(team);
  await move();
  expect(save).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenLastCalledWith([...saved].reverse());
});

it.each(Object.values(dragWords))(
  'provides distinct accessible reorder actions %#',
  ({ up, down, hint }) => {
    for (const text of [up, down, hint]) expect(text.trim()).not.toBe('');
    expect(up).not.toBe(down);
  },
);
