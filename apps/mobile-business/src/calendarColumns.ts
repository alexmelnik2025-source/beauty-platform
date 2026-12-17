import type { Calendar, StaffList } from './api';
import type { DayVisit } from './day';
import type { SalonChoice } from './screens/SalonsScreen';
import { teamForProfiles } from './staffProfile';

// The same salon choice survives switching salons, but never a sign-out or a restart.
export const calendarFilters = new WeakMap<SalonChoice, string>();

/** Keep the schedule and visits from the day response, even if the team read failed. */
export function calendarForTeam(
  day: Calendar,
  team: StaffList,
  salon: Pick<SalonChoice, 'locationId' | 'role'>,
  mine: string | null,
  viewAllAppointments = false,
): Calendar {
  if (salon.role === 'staff') {
    // The grid stays personal. A permitted off-roster booking (e.g. a former
    // specialist) still needs its fallback card, with separate edit permissions.
    const active = new Set(day.staff.map((person) => person.id));
    for (const person of team) if (person.active) active.add(person.id);
    return {
      ...day,
      staff: day.staff.filter((person) => person.id === mine),
      appointments: day.appointments.filter((visit) => {
        const id = visit.staff?.id;
        return !!mine && !!id && (id === mine || (viewAllAppointments && !active.has(id)));
      }),
      blocks: day.blocks?.filter((block) => !block.staffId || block.staffId === mine),
      timeOff: day.timeOff?.filter((off) => off.staffId === mine),
    };
  }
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
