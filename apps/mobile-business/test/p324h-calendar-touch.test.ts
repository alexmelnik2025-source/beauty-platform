import { expect, it, vi } from 'vitest';
import type { Calendar, StaffList } from '../src/api';
import {
  freeRanges,
  gridEditRange,
  gridHours,
  gridItems,
  placeSlot,
  skippedMinutes,
  slotAbove,
} from '../src/calendarTouch';
import { saveStaffOrder } from '../src/staffDrag';

const team = ['a', 'b'].map((id, sortOrder) => ({
  id,
  displayName: id,
  active: true,
  sortOrder,
})) as StaffList;

it('does not save a cancelled drop or move a lone specialist past either edge', async () => {
  const show = vi.fn();
  const save = vi.fn(async () => team);
  for (const to of [-1, 0, 1]) await saveStaffOrder(team.slice(0, 1), 0, to, show, save);
  await saveStaffOrder(team, 1, -1, show, save);
  expect(show).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('checks the order after an incomplete save and allows retry after a failed check', async () => {
  const show = vi.fn();
  const incomplete = team.map(({ id, active, displayName }) => ({
    id,
    active,
    displayName,
  })) as StaffList;
  const read = vi.fn(async () => {
    throw new Error('offline');
  });
  await expect(saveStaffOrder(team, 0, 1, show, async () => incomplete, read)).rejects.toThrow(
    'Incomplete staff order',
  );
  expect(read).toHaveBeenCalledOnce();
  expect(show).toHaveBeenLastCalledWith(team);
  const saved = team.map((row) => ({ ...row, sortOrder: 1 - row.sortOrder }));
  await saveStaffOrder(team, 0, 1, show, async () => saved);
  expect(show).toHaveBeenLastCalledWith([saved[1], saved[0]]);
});

const zone = 'Europe/Warsaw';
const date = '2027-03-28';
const day = [{ start: 0, end: 1440 }];

it('offers no slot if the gesture loses its coordinate', () => {
  expect(placeSlot(day, NaN, 15)).toBeNull();
  expect(slotAbove(day, NaN, 15)).toBeNull();
});

it('keeps a held slot on the correct side of the spring gap and inside the day', () => {
  const gap = skippedMinutes(date, zone);
  expect(gap).toEqual({ start: 120, end: 180 });
  const gaps = freeRanges(day, [gap!], 15);
  expect(slotAbove(gaps, -15, 15)).toEqual({ start: 0, end: 60 });
  expect(slotAbove(gaps, 135, 15)).toEqual({ start: 60, end: 120 });
  expect(slotAbove(gaps, 195, 15)).toEqual({ start: 180, end: 240 });
  expect(slotAbove(gaps, 1455, 15)).toEqual({ start: 1380, end: 1440 });
  expect(gridEditRange(date, zone, { start: 105, end: 165 }, gap, 60)).toBeNull();
  expect(gridEditRange('2027-10-31', zone, { start: 135, end: 195 }, null, 60)).toBeNull();
});

it.each([
  ['2027-03-27T22:45Z', '2027-03-27T23:00Z', '2027-03-27T23:15Z', 0, 60],
  ['2027-03-28T21:30Z', '2027-03-28T21:45Z', '2027-03-28T22:00Z', 1380, 1440],
] as const)(
  'shows cleanup touching midnight for the visit at %s',
  (start, end, blockedUntil, begin, finish) => {
    const calendar = {
      location: { timezone: zone },
      appointments: [
        { id: 'v', staff: { id: 'a' }, status: 'confirmed', start, end, blockedUntil },
      ],
    } as Calendar;
    const items = gridItems(calendar, date, 'a', 'Block', 'Away');
    expect(items.filter((item) => item.kind === 'busy')).toMatchObject([
      { start: begin === 0 ? 0 : 1425, end: finish === 60 ? 15 : 1440 },
    ]);
    expect(gridHours([{ shifts: [], items }])).toEqual({ begin, finish });
  },
);
