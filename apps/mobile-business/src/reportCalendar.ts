import { intlLocale } from './american';
import { addDays, isScheduleDate, todayIn, type DayLocale } from './day';
import { reportDays } from './reports';
import { monthStart, weekStart } from './week';

/** The days of a report being picked in the calendar; null = not chosen yet. */
export type DraftRange = { from: string | null; to: string | null };
export type RangeSide = 'from' | 'to';

/** The server makes a report of at most 366 days. */
export const MAX_REPORT_DAYS = 366;

/**
 * The first day, then the last one. A day before the first one starts the period again, and so
 * does any day once both are chosen.
 */
export function pickReportDay(
  draft: DraftRange,
  active: RangeSide | null,
  day: string,
): { draft: DraftRange; active: RangeSide | null } {
  if (active === 'to' && draft.from && day >= draft.from)
    return { draft: { from: draft.from, to: day }, active: null };
  return { draft: { from: day, to: null }, active: 'to' };
}

export function isReportRange(draft: DraftRange): draft is { from: string; to: string } {
  if (!draft.from || !draft.to) return false;
  const days = reportDays(draft.from, draft.to);
  return days >= 1 && days <= MAX_REPORT_DAYS;
}

/** "1 декабря"; with the year when it is not this one, or when the two days are in different years. */
export function periodDate(
  date: string,
  other: string | null,
  today: string,
  locale: DayLocale,
): string {
  const year = date.slice(0, 4);
  const day = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(date));
  return year !== today.slice(0, 4) || (other && other.slice(0, 4) !== year)
    ? day + (intlLocale(locale) === 'en-US' ? ', ' : ' ') + year
    : day;
}

/** The first days of the weeks that have days of this month. */
export function monthWeeks(month: string): string[] {
  const next = monthStart(month, 1);
  const weeks: string[] = [];
  for (let monday = weekStart(month); monday < next; monday = addDays(monday, 7))
    weeks.push(monday);
  return weeks;
}

/** The current year up to today, an earlier one whole. */
export function yearRange(year: number, today: string): { from: string; to: string } {
  return {
    from: `${year}-01-01`,
    to: year === Number(today.slice(0, 4)) ? today : `${year}-12-31`,
  };
}

/** This year and the earlier ones since the salon is here, newest first. */
export function reportYears(today: string, since: string | null, timeZone: string): number[] {
  const current = Number(today.slice(0, 4));
  const started = since ? new Date(since) : null;
  const first =
    started && Number.isFinite(started.getTime())
      ? Number(todayIn(timeZone, started).slice(0, 4))
      : current;
  const years = [current];
  for (let year = current - 1; year >= first; year--) years.push(year);
  return years;
}

/** "2026" when the period is exactly this calendar year. */
export function wholeYear(from: string, to: string): string | null {
  const year = from.slice(0, 4);
  return isScheduleDate(from) && from === `${year}-01-01` && to === `${year}-12-31` ? year : null;
}
