import { clockText } from './american';
import { isScheduleDate, salonFormatter, weekdayName, type DayLocale } from './day';
import { fill } from './i18n';

/**
 * Task 366: "Klienci widzą teraz: Otwarte · do 20:00" on the business app's day screen — the
 * same line clients see on the salon page and in the catalogue (task 362). Today's real hours
 * come from the public salon page (special days, vacations and salon-wide blocks included); the
 * next days — from its weekly table.
 */

interface Interval {
  start: string;
  end: string;
}

/** What the public salon page gives: its time zone, weekly hours and today's real hours. */
export interface PublicHours {
  timezone: string;
  openingHours: { weekday: number; intervals: Interval[] }[];
  todayHours: { date: string; intervals: Interval[] };
}

export type OpenStatus =
  | { kind: 'open'; until: string }
  | { kind: 'opensToday'; at: string }
  | { kind: 'opensLater'; inDays: number; weekday: number; at: string }
  | { kind: 'closed' }
  | { kind: 'unknown' };

const clockMinutes = (clock: string) => {
  const [h, m] = clock.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

const DAY = 24 * 60;
const MINUTE_MS = 60_000;

/** Local clock boundaries of a transition, measured in minutes from today's midnight. */
type ClockChange = { before: number; after: number };

/** Read the wall clock as a UTC minute index so differences include jumps at clock changes. */
function wallMinute(format: Intl.DateTimeFormat, utcMinute: number): number {
  const p: Record<string, number> = {};
  for (const part of format.formatToParts(utcMinute * MINUTE_MS)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!) / MINUTE_MS;
}

/** Keep the instant as well as its public calendar fields: 02:30 can occur twice. */
class SalonTime {
  readonly date: string;
  readonly weekday: number;
  readonly minute: number;
  readonly #utc: number;
  readonly #wall: number;
  readonly #format: Intl.DateTimeFormat;

  constructor(instant: number, format: Intl.DateTimeFormat) {
    this.#format = format;
    this.#utc = Math.floor(instant / MINUTE_MS);
    this.#wall = wallMinute(format, this.#utc);
    const local = new Date(this.#wall * MINUTE_MS);
    this.date = local.toISOString().slice(0, 10);
    this.weekday = local.getUTCDay() || 7;
    this.minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  }

  nextClockChange(): ClockChange | undefined {
    // Look through the end of the seventh following date. Only a transition week needs a search.
    const offset = this.#wall - this.#utc;
    let low = this.#utc;
    let high = low + 8 * DAY;
    if (wallMinute(this.#format, high) - high === offset) return;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (wallMinute(this.#format, middle) - middle === offset) low = middle;
      else high = middle;
    }
    const midnight = this.#wall - this.minute;
    return { before: high + offset - midnight, after: wallMinute(this.#format, high) - midnight };
  }
}

export function salonNow(instant: number, timeZone: string): SalonTime | null {
  const format = salonFormatter(timeZone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return format && new SalonTime(instant, format);
}

type MinuteRange = { start: number; end: number };

/** Project a day's wall-clock intervals onto elapsed minutes, keeping both copies of a repeated hour. */
function openingRanges(
  intervals: Interval[],
  dayStart: number,
  change: ClockChange | undefined,
): MinuteRange[] {
  const ranges: MinuteRange[] = [];
  for (const interval of intervals) {
    const start = dayStart + clockMinutes(interval.start);
    const end = dayStart + clockMinutes(interval.end);
    if (!change) {
      ranges.push({ start, end });
      continue;
    }
    const beforeEnd = Math.min(end, change.before);
    if (start < beforeEnd) ranges.push({ start, end: beforeEnd });
    const afterStart = Math.max(start, change.after);
    const jump = change.after - change.before;
    if (afterStart < end) ranges.push({ start: afterStart - jump, end: end - jump });
  }
  return ranges.sort((a, b) => a.start - b.start);
}

type Schedule = Pick<PublicHours, 'openingHours' | 'todayHours'>;

// Missing hours are unknown. Only an explicit empty schedule confirms a day off.
function intervalsFor(salon: Schedule, weekday: number, today?: string): Interval[] | null {
  let intervals: Interval[];
  if (
    today &&
    (typeof salon.todayHours?.date !== 'string' || !isScheduleDate(salon.todayHours.date))
  )
    return null;
  if (today && salon.todayHours.date === today) {
    intervals = salon.todayHours.intervals;
  } else {
    if (!Array.isArray(salon.openingHours)) return null;
    const day = salon.openingHours.find((d) => d?.weekday === weekday);
    // A row without a usable weekday could be the missing day's schedule.
    if (
      !day &&
      salon.openingHours.some(
        (d) => !Number.isInteger(d?.weekday) || d.weekday < 1 || d.weekday > 7,
      )
    )
      return null;
    intervals = day ? day.intervals : [];
  }
  if (!Array.isArray(intervals)) return null;
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return intervals.every(
    (i) =>
      typeof i?.start === 'string' &&
      typeof i.end === 'string' &&
      clock.test(i.start) &&
      (clock.test(i.end) || i.end === '24:00') &&
      i.start < i.end,
  )
    ? intervals
    : null;
}

export function openStatus(
  salon: Schedule,
  now: {
    date: string;
    weekday: number;
    minute: number;
    nextClockChange?: () => ClockChange | undefined;
  } | null,
): OpenStatus {
  if (!now) return { kind: 'unknown' };
  const change = now.nextClockChange?.();
  for (let inDays = 0; inDays <= 7; inDays++) {
    const weekday = ((now.weekday - 1 + inDays) % 7) + 1;
    const intervals = intervalsFor(salon, weekday, inDays === 0 ? now.date : undefined);
    if (!intervals) return { kind: 'unknown' };
    const dayStart = inDays * DAY;
    const clock = (elapsed: number) => {
      const jump = change && elapsed >= change.before ? change.after - change.before : 0;
      const minute = Math.min(DAY, Math.max(0, elapsed + jump - dayStart));
      return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    };
    let until: number | undefined;
    for (const range of openingRanges(intervals, dayStart, change)) {
      if (range.end <= now.minute) continue;
      if (range.start > (until ?? now.minute)) {
        if (until !== undefined) break;
        const at = clock(range.start);
        return inDays === 0
          ? { kind: 'opensToday', at }
          : { kind: 'opensLater', inDays, weekday, at };
      }
      until = Math.max(until ?? range.end, range.end);
    }
    if (until !== undefined) return { kind: 'open', until: clock(until) };
  }
  return { kind: 'closed' };
}

/** The status in the app's language, as clients read it. */
export function openStatusText(
  status: OpenStatus,
  t: {
    openUntil: string;
    openUntilMidnight: string;
    opensToday: string;
    opensLater: string;
    tomorrow: string;
    closedNow: string;
  },
  locale: DayLocale,
): string {
  switch (status.kind) {
    case 'open':
      return status.until === '24:00'
        ? t.openUntilMidnight
        : fill(t.openUntil, { time: clockText(status.until) });
    case 'opensToday':
      return fill(t.opensToday, { time: clockText(status.at) });
    case 'opensLater':
      return fill(t.opensLater, {
        day: status.inDays === 1 ? t.tomorrow : weekdayName(status.weekday, locale),
        time: clockText(status.at),
      });
    case 'unknown':
      return '—';
    case 'closed':
      return t.closedNow;
  }
}

/** Today's hours as one line: "09:00–14:00, 15:00–20:00"; empty when closed all day. */
export function todayHoursText(salon: PublicHours, instant: number): string {
  const now = salonNow(instant, salon.timezone);
  if (!now) return '';
  const list = intervalsFor(salon, now.weekday, now.date);
  if (!list) return '';
  const text = [...list]
    .sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start))
    .map((i) => `${i.start}–${i.end}`)
    .join(', ');
  return clockText(text);
}
