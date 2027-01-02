import type { Calendar, StaffList } from './api';
import type { DayVisit } from './day';
import { summaryAppointments } from './dayOverview';
import type { SalonChoice } from './screens/SalonsScreen';
import { teamForProfiles } from './staffProfile';

// The same salon choice survives switching salons, but never a sign-out or a restart.
export const calendarFilters = new WeakMap<SalonChoice, string>();

type Column = Calendar['staff'][number];

function completeColumn(person: Column, fallbackName = '—'): Column {
  if (person.displayName?.trim() && person.days) return person;
  return {
    ...person,
    displayName: person.displayName?.trim() || fallbackName,
    days: person.days ?? [],
  };
}

/** One specialist's own column: their hours, visits, absences and blocks (and the whole salon's). */
export function onlyColumn(day: Calendar, staffId: string | null, fallbackName?: string): Calendar {
  return {
    ...day,
    staff: (day.staff ?? [])
      .filter((person) => staffId && person?.id === staffId)
      .map((person) => completeColumn(person, fallbackName)),
    appointments: summaryAppointments(day.appointments ?? [], staffId),
    blocks: day.blocks?.filter((block) => !block.staffId || block.staffId === staffId),
    ...(day.linkedBusy ? { linkedBusy: day.linkedBusy.filter((b) => b.staffId === staffId) } : {}),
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
  if (!everyone) {
    const name = team
      ?.find(
        (person) =>
          person?.id === mine && (!person.locationId || person.locationId === salon.locationId),
      )
      ?.displayName?.trim();
    return onlyColumn(day, mine, name || undefined);
  }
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
  const remaining = new Map(
    (day.staff ?? []).flatMap((person) => {
      const id = person?.id;
      return id ? [[id, person] as const] : [];
    }),
  );
  const staff = new Map<string, Column>();
  for (const person of teamForProfiles((team ?? []).filter((person) => person?.id))) {
    if (staff.has(person.id)) continue;
    const scheduled = remaining.get(person.id);
    remaining.delete(person.id);
    if (person.active === false || (person.locationId && person.locationId !== salon.locationId))
      continue;
    const name = person.displayName?.trim() || '—';
    staff.set(
      person.id,
      scheduled ? completeColumn(scheduled, name) : { id: person.id, displayName: name, days: [] },
    );
  }
  // The calendar refreshes more often than the directory and can contain new hires.
  for (const person of remaining.values()) staff.set(person.id, completeColumn(person));
  return { ...day, staff: [...staff.values()], appointments: day.appointments ?? [] };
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
