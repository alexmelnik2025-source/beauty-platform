import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { gridItems, visitConflicts } from '../src/calendarTouch';
import { onlyColumn } from '../src/calendarColumns';

it('keeps linked time read-only and excludes it from free space and drag destinations', () => {
  const start = '2027-01-08T10:00:00Z';
  const end = '2027-01-08T10:45:00Z';
  const calendar = {
    location: { timezone: 'UTC' },
    appointments: [],
    linkedBusy: [{ staffId: 'local', start, end }],
  } as unknown as Calendar;
  const items = gridItems(calendar, '2027-01-08', 'local', 'Busy', 'Away');
  expect(items).toMatchObject([{ kind: 'busy', title: 'Busy', start: 600, end: 645 }]);
  expect(items[0]?.off).toBeUndefined();
  expect(items[0]?.block).toBeUndefined();
  const visit = {
    staff: { id: 'local' },
    start: '2027-01-08T09:00:00Z',
    end: '2027-01-08T09:45:00Z',
  } as Calendar['appointments'][number];
  expect(visitConflicts(calendar, visit, end, start)).toBe(true);
  expect(visitConflicts(calendar, visit, start, '2027-01-08T09:15:00Z')).toBe(false);
  expect(onlyColumn(calendar, 'other').linkedBusy).toEqual([]);
});
