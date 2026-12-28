import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { shortDay, timeIn, visitsOfDay } from '../src/day';

const date = '2026-10-25';
const timezone = 'Europe/Warsaw';
const visit = {
  id: 'early',
  date,
  time: '02:10',
  start: date + 'T00:10Z',
  end: date + 'T00:40Z',
  status: 'confirmed',
  service: { name: 'Cut' },
};
function list(...appointments: (typeof visit)[]) {
  return visitsOfDay({ location: { timezone }, appointments } as unknown as Calendar, date);
}

it('distinguishes identical local slots on opposite sides of the Warsaw rollback', () => {
  const late = { ...visit, id: 'late', start: date + 'T01:10Z', end: date + 'T01:40Z' };
  expect(list(late, visit)).toMatchObject([
    { id: 'early', start: '02:10 GMT+2', end: '02:40 GMT+2' },
    { id: 'late', start: '02:10 GMT+1', end: '02:40 GMT+1' },
  ]);
  expect(list(visit, { ...visit, id: 'parallel' }).map((v) => v.start)).toEqual(['02:10', '02:10']);
});

it('keeps the day list usable when one visit lacks an end timestamp', () => {
  expect(list({ ...visit, end: '' })).toMatchObject([{ start: '02:10', end: '—' }]);
});

it('keeps the server clock label when the start instant is missing', () => {
  expect(list({ ...visit, start: '' })).toMatchObject([{ start: '02:10', end: '02:40' }]);
});

it('shows a placeholder for a missing clock time', () => {
  expect(timeIn('', timezone)).toBe('—');
});

const now = new Date('2026-12-31T23:00Z');
it('handles a stale salon zone in client dates', () => {
  expect(shortDay(now.toISOString(), 'Europe/Warszawa', 'en', now)).toBe('—');
});

it('handles an incomplete client date', () => {
  expect(shortDay('', timezone, 'en', now)).toBe('—');
});

it('compares years at salon midnight', () => {
  expect(shortDay('2026-12-31T22:59Z', timezone, 'en', now)).toBe('31 December 2026');
  expect(shortDay(now.toISOString(), timezone, 'en', now)).toBe('1 January');
});
