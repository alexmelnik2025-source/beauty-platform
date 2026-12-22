import { expect, it, vi } from 'vitest';
import type { StaffList } from '../src/api';
import { recoveredOrganization } from '../src/newSalon';
import { saveStaffOrder } from '../src/staffDrag';

const attempt = { name: 'Studio', previousIds: ['old'] };
const owner = { id: 'new', name: 'Studio', role: 'owner' };

it('only recovers a unique new owner membership with the submitted name', () => {
  const existing = [
    { ...owner, id: 'old' },
    { ...owner, id: 'staff', role: 'staff' },
  ];
  expect(recoveredOrganization(attempt, existing)).toBeNull();
  expect(recoveredOrganization(attempt, [...existing, owner])).toEqual(owner);
  expect(recoveredOrganization(attempt, [owner, { ...owner, id: 'second' }])).toBe('ambiguous');
  expect(recoveredOrganization(attempt, [{ ...owner, name: 'Other' }])).toBe('ambiguous');
});

const team = ['a', 'b'].map((id, sortOrder) => ({ id, sortOrder, active: true })) as StaffList;
const offline = new Error('lost reply');
const save = async () => {
  throw offline;
};
it('compares server sort positions, not response array positions', async () => {
  const show = vi.fn();
  const saved = team.map((row) => ({ ...row, sortOrder: 1 - row.sortOrder }));
  await saveStaffOrder(team, 0, 1, show, save, async () => saved);
  expect(show).toHaveBeenLastCalledWith([saved[1], saved[0]]);
});
it.each(['unchanged', 'partial', 'unavailable'])(
  'rolls back when verification is %s',
  async (result) => {
    const show = vi.fn();
    await expect(
      saveStaffOrder(team, 0, 1, show, save, async () => {
        if (result === 'unavailable') throw new Error('read failed');
        return result === 'partial' ? team.slice(1) : team;
      }),
    ).rejects.toBe(offline);
    expect(show).toHaveBeenLastCalledWith(team);
  },
);
