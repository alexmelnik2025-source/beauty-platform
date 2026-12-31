import { expect, it } from '@jest/globals';
import type { Calendar } from '../src/api';
import { bestWindows, loadHours, weekLoad } from '../src/calendarLoad';

const monday = '2026-12-14';
const shift = { date: monday, intervals: [{ start: '09:00', end: '11:00' }] };
const staff = ['a', 'b'].map((id) => ({ id, displayName: id, days: [shift] }));

it.each([
  { scenario: 'no staff', staff: [], timeOff: [] },
  {
    scenario: 'all staff away',
    staff,
    timeOff: staff.map(({ id }) => ({
      staffId: id,
      start: monday + 'T09:00:00+01:00',
      end: monday + 'T11:00:00+01:00',
    })),
  },
])('keeps seven days without capacity for $scenario', ({ staff, timeOff }) => {
  const days = weekLoad(
    {
      location: { timezone: 'Europe/Warsaw' },
      appointments: [],
      blocks: [],
      staff,
      timeOff,
    } as unknown as Calendar,
    monday,
    monday,
  );
  expect(days.map((day) => day.date)).toEqual([
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
  ]);
  for (const day of days) {
    expect(day.percent).toBeNull();
    expect(day.free).toEqual([]);
  }
  expect(loadHours(days)).toEqual([]);
  expect(bestWindows(days, monday, 0)).toEqual([]);
});
