import type { OpenVisits } from '../api';
import { isScheduleDate } from '../day';
import { isUsableOpenVisit } from './useOpenVisits';

export type OpenVisit = OpenVisits['visits'][number];
export type OpenVisitDay = { date: string; count: number; visits: OpenVisit[] };

/**
 * The days with visits not closed yet, newest first. The server counts every day, but gives at
 * most 1000 visits, so `count` can be higher than the number of visits.
 */
export function openVisitDays(list: OpenVisits | null): {
  days: OpenVisitDay[];
  /** Some visits cannot be shown: the answer is broken, not only long. */
  incomplete: boolean;
} {
  const byDate = new Map<string, OpenVisitDay>();
  let incomplete = !!list?.total && !list.visits?.length;
  for (const day of list?.days ?? []) {
    if (isScheduleDate(day?.date) && Number.isSafeInteger(day.count) && day.count > 0)
      byDate.set(day.date, { date: day.date, count: day.count, visits: [] });
  }
  for (const visit of list?.visits ?? []) {
    if (!isUsableOpenVisit(visit)) {
      incomplete = true;
      continue;
    }
    const day = byDate.get(visit.date) ?? { date: visit.date, count: 0, visits: [] };
    day.visits.push(visit);
    day.count = Math.max(day.count, day.visits.length);
    byDate.set(visit.date, day);
  }
  const days = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  return { days, incomplete };
}
