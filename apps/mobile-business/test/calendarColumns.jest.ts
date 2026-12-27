import { expect, test } from '@jest/globals';
import type { Calendar, StaffList } from '../src/api';
import { calendarCards, calendarForTeam, onlyColumn } from '../src/calendarColumns';
import { gridItems } from '../src/calendarTouch';
import { visitsOfDay } from '../src/day';

const date = '2026-12-15';
const team = ['Ilian', 'Alexandr', 'Nazar', 'Inactive', 'Elsewhere']
  .map((displayName, i) => ({
    id: String(i),
    displayName,
    sortOrder: i,
    active: i !== 3,
    locationId: i === 4 ? 'other' : 'salon',
  }))
  .reverse() as StaffList;
const day = {
  from: date,
  to: date,
  location: { timezone: 'Europe/Warsaw' },
  staff: ['1', '0'].map((id) => ({
    id,
    displayName: team.find((p) => p.id === id)!.displayName,
    days: [{ date, intervals: [{ start: '10:00', end: '18:00' }] }],
  })),
  appointments: [null, '1', '0', '2'].map((id, i) => ({
    id: 'visit' + i,
    staff: id ? { id } : null,
    date,
    time: '12:00',
    start: date + 'T12:00:00+01:00',
    end: date + 'T12:30:00+01:00',
    status: 'confirmed',
    service: { name: 'Cut' },
  })),
  blocks: [],
  timeOff: [],
} as unknown as Calendar;

test.each(['owner', 'manager'] as const)(
  '%s sees the active local team in schedule order and every visit once',
  (role) => {
    const calendar = calendarForTeam(day, team, { locationId: 'salon', role }, '1');
    expect(calendar.staff.map((s) => s.displayName)).toEqual(['Ilian', 'Alexandr', 'Nazar']);
    expect(calendar.staff[2]?.days).toEqual([]);
    expect(
      calendar.staff.map((s) => gridItems(calendar, date, s.id, '', '').map((v) => v.id)),
    ).toEqual([['visit2'], ['visit1'], ['visit3']]);
    const cards = calendarCards(visitsOfDay(calendar, date));
    expect(cards.firstUnassigned?.id).toBe('visit0');
    expect(cards.visits.map((v) => v.id)).toEqual(['visit1', 'visit2', 'visit3', 'visit0']);
  },
);

test('a single returned column does not collapse the salon, and a failed directory read keeps the calendar', () => {
  const owner = { locationId: 'salon', role: 'owner' } as const;
  expect(
    calendarForTeam({ ...day, staff: day.staff.slice(0, 1) }, team, owner, null).staff.map(
      (s) => s.id,
    ),
  ).toEqual(['0', '1', '2']);
  expect(calendarForTeam(day, [], owner, null).staff).toEqual(day.staff);
});

test('staff never sees other or unassigned visits, including before the account is linked', () => {
  const salon = { locationId: 'salon', role: 'staff' } as const;
  const mine = calendarForTeam(day, team, salon, '1');
  expect(mine.staff.map((s) => s.id)).toEqual(['1']);
  expect(visitsOfDay(mine, date).map((v) => v.id)).toEqual(['visit1']);
  expect(calendarForTeam(day, team, salon, null)).toMatchObject({ staff: [], appointments: [] });
});

test('with the right to see all, every active column is shown, the own one first', () => {
  const salon = { locationId: 'salon', role: 'staff' } as const;
  const former = {
    ...day.appointments[1]!,
    id: 'old',
    staff: { id: '3', displayName: 'Inactive' },
  };
  const response = { ...day, appointments: [...day.appointments, former] };
  const columns = (mine: string | null, everyone: boolean) =>
    calendarForTeam(response, team, salon, mine, everyone).staff.map((s) => s.displayName);
  expect(columns('1', true)).toEqual(['Alexandr', 'Ilian', 'Nazar']);
  // Reception without a specialist's profile: the salon's order.
  expect(columns(null, true)).toEqual(['Ilian', 'Alexandr', 'Nazar']);
  expect(columns('1', false)).toEqual(['Alexandr']);
  // A former specialist's card stays reachable; a visit without a specialist is for the managers.
  const everyone = calendarForTeam(response, team, salon, '1', true);
  expect(everyone.appointments.map((v) => v.id)).toEqual(['visit1', 'visit2', 'visit3', 'old']);
  expect(calendarForTeam(response, team, salon, '1').appointments.map((v) => v.id)).toEqual([
    'visit1',
  ]);
  // Also before the team directory is read.
  expect(calendarForTeam(response, [], salon, '0', true).staff.map((s) => s.id)).toEqual([
    '0',
    '1',
  ]);
});

test('the own column keeps its absences and blocks, and those of the whole salon', () => {
  const part = (id: string, staffId: string | null) => ({ id, staffId });
  const own = onlyColumn(
    {
      ...day,
      blocks: [part('a', '1'), part('b', '2'), part('c', null)],
      timeOff: [part('d', '1'), part('e', '2')],
    } as unknown as Calendar,
    '1',
  );
  expect(own.blocks?.map((b) => b.id)).toEqual(['a', 'c']);
  expect(own.timeOff?.map((o) => o.id)).toEqual(['d']);
});
