import { addDays, instantToLocal } from '../scheduling/time';

/** «Клиенты возвращаются»: the two windows of the switch, in months. */
export const RETURN_WINDOWS = [3, 6] as const;
/** First visits are taken from this many months, the latest ones whose window is over. */
export const COHORT_MONTHS = 12;
/** With fewer clients a percent says nothing: the app shows «Пока мало данных». */
export const MIN_RETURN_CLIENTS = 10;

/** The same day `months` later (or earlier); the last day of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 8);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return first + String(Math.min(day, last)).padStart(2, '0');
}

/**
 * The month so far, the month before up to the same day (its last day when it is shorter: 31
 * December is compared with 30 November), and the whole month before.
 */
export function analysisPeriods(today: string) {
  const sameDay = addMonths(today, -1);
  const from = `${sameDay.slice(0, 8)}01`;
  return {
    current: { from: `${today.slice(0, 8)}01`, to: today },
    previousToDate: { from, to: sameDay },
    previous: { from, to: addDays(`${today.slice(0, 8)}01`, -1) },
  };
}

/** The first local day whose visits may belong to the cohort of a window. */
export const cohortStart = (today: string, months: number) =>
  addMonths(today, -(months + COHORT_MONTHS));

/**
 * How many of a specialist's clients come back to them within `months`.
 *
 * - `visits`: the visits to this specialist that took place, by clients with a card.
 * - Cohort: each client counts once, by their first such visit in the twelve months of visits
 *   whose window is already over (the visit's day + `months` is before today).
 * - Returned: another visit to the same specialist on a later day, up to the visit's day +
 *   `months` inclusive. A second service on the same day is the same visit.
 */
export function returningClients(
  visits: readonly { customerId: string; startAt: Date }[],
  today: string,
  months: number,
  timeZone: string,
) {
  const from = cohortStart(today, months);
  const days = new Map<string, string[]>();
  for (const visit of visits) {
    const day = instantToLocal(visit.startAt.getTime(), timeZone).date;
    if (day < from || day > today) continue;
    days.set(visit.customerId, [...(days.get(visit.customerId) ?? []), day]);
  }
  let clients = 0;
  let returned = 0;
  for (const own of days.values()) {
    own.sort();
    const first = own[0]!;
    const deadline = addMonths(first, months);
    if (deadline >= today) continue;
    clients++;
    if (own.some((day) => day > first && day <= deadline)) returned++;
  }
  return {
    months,
    clients,
    returned,
    percent: clients < MIN_RETURN_CLIENTS ? null : Math.round((returned / clients) * 100),
  };
}
