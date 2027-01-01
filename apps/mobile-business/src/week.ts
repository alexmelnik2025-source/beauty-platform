import { clockText, weekOrder } from './american';
import { isWorkingInterval } from './hours';
import type { Calendar } from './api';
import { fill, type Dictionary } from './i18n';
import { addDays, timeIn } from './day';

/** Task 214: the first day of the week that holds `date`: Monday, in a salon in the USA Sunday. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  return addDays(date, -weekOrder().indexOf(weekday));
}

/** Anchor month navigation on the first, so that January 31 always advances to February. */
export function monthStart(date: string, offset: -1 | 0 | 1 = 0): string {
  const first = new Date(date.slice(0, 7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + offset);
  return first.toISOString().slice(0, 10);
}

export type WeekDay = {
  date: string;
  /** Visits that are not cancelled (also the ones waiting for the salon's answer). */
  visits: number;
  /** Visits waiting for the salon to accept them ("Ochrona przed odwołaniami"). */
  waiting: number;
  /** From the first visit's start to the last visit's end, "09:00–18:30"; null without visits. */
  span: string | null;
  /** How many specialists work that day by the schedule. */
  working: number;
};

/** The seven days of the week starting `from`: how full each day is. */
export function weekSummary(calendar: Calendar, from: string): WeekDay[] {
  type Visit = Calendar['appointments'][number];
  const days = new Map<
    string,
    { visits: number; waiting: number; first: Visit | null; end: string; working: number }
  >();
  for (let i = 0; i < 7; i++) {
    days.set(addDays(from, i), { visits: 0, waiting: 0, first: null, end: '', working: 0 });
  }
  for (const visit of calendar.appointments ?? []) {
    const day = days.get(visit?.date);
    if (
      !day ||
      visit.status === 'held' ||
      visit.status === 'expired' ||
      visit.status === 'cancelled'
    )
      continue;
    day.visits++;
    if (visit.awaitingApproval) day.waiting++;
    // A partial visit still counts but cannot establish a time span.
    if (!visit.time || !(Date.parse(visit.start) < Date.parse(visit.end))) continue;
    if (!day.first || Date.parse(visit.start) < Date.parse(day.first.start)) day.first = visit;
    if (!day.end || Date.parse(visit.end) > Date.parse(day.end)) day.end = visit.end;
  }
  for (const specialist of calendar.staff ?? []) {
    for (const shift of specialist?.days ?? []) {
      const day = days.get(shift?.date);
      if (day && shift.intervals?.some(isWorkingInterval)) day.working++;
    }
  }
  return Array.from(days, ([date, { visits, waiting, first, end, working }]) => ({
    date,
    visits,
    waiting,
    working,
    span:
      first && calendar.location?.timezone
        ? clockText(`${first.time}–${timeIn(end, calendar.location.timezone)}`)
        : null,
  }));
}

export function weekDayDescription(day: WeekDay, w: Dictionary['week']): string {
  return [
    day.visits > 0 ? fill(w.visits, { n: String(day.visits) }) : w.free,
    day.span,
    day.waiting > 0 ? fill(w.waiting, { n: String(day.waiting) }) : null,
    day.working > 0 ? fill(w.working, { n: String(day.working) }) : w.closed,
  ]
    .filter(Boolean)
    .join(' · ');
}
