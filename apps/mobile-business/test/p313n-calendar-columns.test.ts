import { expect, it } from 'vitest';
import type { Calendar, StaffList } from '../src/api';
import { calendarForTeam, onlyColumn } from '../src/calendarColumns';

const salon = { locationId: 'local', role: 'owner' } as const;
const person = { id: 'a', displayName: 'Alex', active: true, locationId: 'local' };
const team = [person] as StaffList;
const days = [{ date: '2026-12-28', intervals: [{ start: '09:00', end: '12:00' }] }];
const column = { id: person.id, displayName: person.displayName, days };

function response(staff: unknown) {
  return { staff, appointments: [{ id: 'visit', staff: person }] } as unknown as Calendar;
}

it('renders a repeated directory entry once with its original shifts', () => {
  const day = response([column]);
  expect(calendarForTeam(day, [...team, ...team], salon, null).staff).toEqual([column]);
});

it('keeps the name from the directory when the calendar omits it', () => {
  const day = response([{ id: person.id, days }]);
  expect(calendarForTeam(day, team, salon, null).staff).toEqual([column]);
});

it('keeps visits and supplies an empty schedule when hours are missing, even offline', () => {
  const day = response([person]);
  for (const result of [onlyColumn(day, person.id), calendarForTeam(day, [], salon, null)]) {
    expect(result.staff[0]?.days).toEqual([]);
    expect(result.appointments).toEqual(day.appointments);
  }
});

it('keeps assigned visits when the calendar omits the staff list', () => {
  const day = response(undefined);
  expect(calendarForTeam(day, team, salon, null).staff).toEqual([{ ...column, days: [] }]);
  expect(onlyColumn(day, person.id).appointments).toEqual(day.appointments);
});
