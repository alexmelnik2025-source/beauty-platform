import type { Calendar, StaffList } from './api';
import type { DayVisit } from './day';
import { summaryAppointments } from './dayOverview';
import type { SalonChoice } from './screens/SalonsScreen';
import { teamForProfiles } from './staffProfile';

// The same salon choice survives switching salons, but never a sign-out or a restart.
export const calendarFilters = new WeakMap<SalonChoice, string>();

/** One specialist's own column: their hours, visits, absences and blocks (and the whole salon's). */
export function onlyColumn(day: Calendar, staffId: string | null): Calendar {
  return {
    ...day,
    staff: day.staff.filter((person) => person.id === staffId),
    appointments: summaryAppointments(day.appointments, staffId),
    blocks: day.blocks?.filter((block) => !block.staffId || block.staffId === staffId),
    timeOff: day.timeOff?.filter((off) => off.staffId === staffId),
  };
}

/**
 * Keep the schedule and visits from the day response, even if the team read failed.
 * Staff see their own column, or with `everyone` (the right to see all appointments and the
 * switch on "All staff") the whole team with their own column first.
 */
export function calendarForTeam(
  day: Calendar,
  team: StaffList,
  salon: Pick<SalonChoice, 'locationId' | 'role'>,
  mine: string | null,
  everyone = false,
): Calendar {
  if (salon.role !== 'staff') return teamColumns(day, team, salon);
  if (!everyone) return onlyColumn(day, mine);
  const all = teamColumns(day, team, salon);
  return {
    ...all,
    staff: [
      ...all.staff.filter((person) => person.id === mine),
      ...all.staff.filter((person) => person.id !== mine),
    ],
    appointments: all.appointments.filter((visit) => !!visit.staff?.id),
  };
}

function teamColumns(
  day: Calendar,
  team: StaffList,
  salon: Pick<SalonChoice, 'locationId'>,
): Calendar {
  if (!team.length) return day;
  const remaining = new Map(day.staff.map((person) => [person.id, person]));
  const staff: Calendar['staff'] = [];
  for (const person of teamForProfiles(team)) {
    const scheduled = remaining.get(person.id);
    remaining.delete(person.id);
    if (person.active === false || (person.locationId && person.locationId !== salon.locationId))
      continue;
    staff.push(scheduled ?? { id: person.id, displayName: person.displayName, days: [] });
  }
  // The calendar refreshes more often than the directory and can contain new hires.
  return { ...day, staff: staff.concat([...remaining.values()]) };
}

/** Preserve chronological order within each group. */
export function calendarCards(visits: DayVisit[]) {
  const firstUnassigned = visits.find((v) => !v.staffId);
  return {
    visits: firstUnassigned
      ? [...visits.filter((v) => v.staffId), ...visits.filter((v) => !v.staffId)]
      : visits,
    firstUnassigned,
  };
}
