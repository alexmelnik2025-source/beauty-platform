import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { bestWindows, loadHours, weekLoad } from '../src/calendarLoad';
import { weekStart, weekSummary } from '../src/week';

function calendar(from: string, to: string): Calendar {
  return {
    from,
    to,
    location: {
      id: 'salon',
      name: 'Salon',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    staff: [],
    appointments: [],
    blocks: [],
    timeOff: [],
  };
}

function shift(date: string, start: string, end: string) {
  return { id: 'a', displayName: 'A', days: [{ date, intervals: [{ start, end }] }] };
}

function visit(start: string, end: string) {
  return {
    id: start,
    staff: { id: 'a' },
    status: 'confirmed',
    date: start.slice(0, 10),
    time: start.slice(11, 16),
    start,
    end,
    blockedUntil: end,
  } as Calendar['appointments'][number];
}

it('counts a New Year overnight visit on Sunday but carries its occupied minutes into Monday', () => {
  const data = calendar('2023-12-25', '2024-01-07');
  data.staff = [shift('2024-01-01', '00:00', '01:00')];
  data.appointments = [visit('2023-12-31T23:45:00+01:00', '2024-01-01T00:15:00+01:00')];
  const previous = weekStart('2023-12-31');
  const monday = weekStart('2024-01-01');
  expect(previous).toBe('2023-12-25');
  expect(monday).toBe('2024-01-01');
  expect(weekSummary(data, previous)[6]).toMatchObject({
    date: '2023-12-31',
    visits: 1,
    span: '23:45–00:15',
  });
  expect(weekLoad(data, monday, monday)[0]).toMatchObject({
    date: monday,
    visits: 0,
    span: null,
    percent: 25,
    free: [{ start: 15, end: 60 }],
  });
});

it('offers no hours for an empty week and 0% for the first shift added across the spring gap', () => {
  const data = calendar('2027-03-22', '2027-03-28');
  const load = () => weekLoad(data, weekStart(data.to), data.from);
  const empty = load();
  expect(empty.map((day) => day.percent)).toEqual([null, null, null, null, null, null, null]);
  expect(loadHours(empty)).toEqual([]);
  expect(bestWindows(empty, data.from, 0)).toEqual([]);

  data.staff = [shift(data.to, '01:30', '04:00')];
  const days = load();
  expect(days[6]).toMatchObject({
    date: data.to,
    percent: 0,
    free: [
      { start: 90, end: 120 },
      { start: 180, end: 240 },
    ],
  });
  expect(days[6]?.hours[2]).toEqual({ working: 0, busy: 0 });
  expect(bestWindows(days, data.from, 0)).toEqual([{ date: data.to, start: 180, end: 240 }]);

  data.appointments = [visit('2027-03-28T01:45:00+01:00', '2027-03-28T03:30:00+02:00')];
  expect(load()[6]).toMatchObject({
    span: '01:45–03:30',
    percent: 50,
    free: [
      { start: 90, end: 105 },
      { start: 210, end: 240 },
    ],
  });
});

it('counts visits in both occurrences of the autumn hour without charging the same grid minutes twice', () => {
  const data = calendar('2027-10-25', '2027-10-31');
  data.staff = [shift(data.to, '02:00', '03:00')];
  data.appointments = [
    visit('2027-10-31T02:15:00+01:00', '2027-10-31T03:00:00+01:00'),
    visit('2027-10-31T02:15:00+02:00', '2027-10-31T02:45:00+02:00'),
  ];
  const sunday = () => weekLoad(data, data.from, data.from)[6];
  expect(sunday()).toMatchObject({ visits: 2, percent: 75, free: [{ start: 120, end: 135 }] });
  data.appointments.push(visit('2027-10-31T02:00:00+02:00', '2027-10-31T02:30:00+02:00'));
  const full = sunday();
  expect(full).toMatchObject({ visits: 3, span: '02:00–03:00', percent: 100, free: [] });
  expect(full?.hours[2]).toEqual({ working: 1, busy: 1 });
});
