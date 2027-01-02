import { expect, it } from 'vitest';
import type { TimeBlock, TimeBlockList } from '../src/api';
import { blocksOfDay, newBlockExists } from '../src/blocks';

const zone = 'Europe/Warsaw';

function block(id: string, start: string, end: string): TimeBlock {
  return {
    id,
    start,
    end,
    date: start.slice(0, 10),
    time: start.slice(11, 16),
    locationId: 'salon',
    staffId: null,
    reason: null,
    seriesId: null,
    version: 1,
    deleted: false,
    updatedAt: start,
  };
}

it('keeps overlapping salon and specialist blocks when the clock rolls back inside the first block', () => {
  const salon = block('salon-wide', '2027-10-31T02:45:00+02:00', '2027-10-31T02:20:00+01:00');
  const personal = {
    ...block('break', '2027-10-31T02:10:00+01:00', '2027-10-31T02:40:00+01:00'),
    staffId: 'anna',
  };

  expect(blocksOfDay([personal, salon], [], '2027-10-31', zone)).toMatchObject([
    { id: 'salon-wide', start: '02:45', end: '02:20', staffId: null },
    { id: 'break', start: '02:10', end: '02:40', staffId: 'anna' },
  ]);
});

it('splits a weekly night block at salon midnight and uses the new offset after the spring gap', () => {
  const night = {
    ...block('night', '2027-03-27T22:30:00Z', '2027-03-28T01:15:00Z'),
    seriesId: 'weekly',
    reason: 'Maintenance',
  };
  const details = { id: 'night', seriesId: 'weekly', reason: 'Maintenance' };

  expect(blocksOfDay([night], [], '2027-03-27', zone)).toMatchObject([
    { ...details, start: '23:30', end: '24:00' },
  ]);
  expect(blocksOfDay([night], [], '2027-03-28', zone)).toMatchObject([
    { ...details, start: '00:00', end: '03:15' },
  ]);
});

it('skips missing rows and starts without treating an unlisted specialist as the whole salon', () => {
  const valid = {
    ...block('break', '2027-01-02T09:00:00Z', '2027-01-02T09:30:00Z'),
    staffId: 'unlisted',
  };
  const rows = [null, { id: 'partial', end: valid.end }, valid] as TimeBlockList;

  expect(blocksOfDay(rows, [], '2027-01-02', zone)).toMatchObject([
    { id: 'break', start: '10:00', end: '10:30', staffId: 'unlisted', staff: null },
  ]);
});

it('does not confirm a save from a partial response containing only the other occurrence of the same local times', () => {
  const requested = block('first', '2027-10-31T02:10:00+02:00', '2027-10-31T02:40:00+02:00');
  const second = block('second', '2027-10-31T02:10:00+01:00', '2027-10-31T02:40:00+01:00');
  const saved = block('saved', '2027-10-31T00:10:00Z', '2027-10-31T00:40:00Z');

  expect(newBlockExists([second], new Set(), requested, 1, zone)).toBe(false);
  expect(newBlockExists([second, saved], new Set(), requested, 1, zone)).toBe(true);
});
