import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { weekLoad } from '../src/calendarLoad';
import { gridItems, visitConflicts } from '../src/calendarTouch';

const date = '2026-12-28';
const visit = {
  id: 'night',
  date: '2026-12-27',
  time: '23:45',
  start: '2026-12-27T22:45:00Z',
  end: '2026-12-27T23:30:00Z',
  blockedUntil: '',
  staff: { id: 'a' },
  service: { name: 'Cut' },
  status: 'confirmed',
};
function calendar(appointments: unknown[], blocks: unknown[] = []) {
  return {
    location: { timezone: 'Europe/Warsaw' },
    staff: [{ id: 'a', days: [{ date, intervals: [{ start: '00:00', end: '01:00' }] }] }],
    appointments,
    blocks,
    timeOff: [],
  } as unknown as Calendar;
}

it('keeps the overnight visit in the weekly load when cleanup is empty', () => {
  expect(weekLoad(calendar([visit]), date, date)[0]).toMatchObject({
    percent: 50,
    free: [{ start: 30, end: 60 }],
  });
});

it.each(['', 'invalid', visit.start])(
  'checks the full visit when cleanup is %s',
  (blockedUntil) => {
    const other = { ...visit, blockedUntil };
    const moving = { ...visit, id: 'moving', blockedUntil: visit.end };
    const data = calendar([other, moving]);
    const start = '2026-12-27T23:15:00Z';
    const end = '2026-12-27T23:45:00Z';
    expect(visitConflicts(data, data.appointments[1]!, end, start)).toBe(true);
    expect(visitConflicts(data, data.appointments[1]!, end, visit.end)).toBe(false);
  },
);

it('checks blocks when the moved visit has an empty cleanup timestamp', () => {
  const data = calendar([visit], [{ start: visit.start, end: visit.end }]);
  expect(visitConflicts(data, data.appointments[0]!, visit.end, '2026-12-27T22:30:00Z')).toBe(
    false,
  );
  expect(
    visitConflicts(data, data.appointments[0]!, '2026-12-27T23:45:00Z', '2026-12-27T23:15:00Z'),
  ).toBe(true);
});

it('keeps a visit without service details occupied on the grid', () => {
  const data = calendar([{ ...visit, service: null }]);
  expect(gridItems(data, date, 'a', '', '')).toMatchObject([
    { id: visit.id, kind: 'visit', start: 0, end: 30 },
  ]);
});
