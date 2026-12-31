import type { StaffList, TimeOff, WorkingHours } from './api';
import { localToIso } from './blocks';
import { addDays, daysOff, isScheduleDate, salonFormatter } from './day';

/**
 * Task 95: "Grafik zespołu" — the owner or a manager changes a specialist's weekly hours in the
 * app: from, to and the breaks of each day, picked and not typed. A day is kept as text
 * ("09:00–14:00, 15:00–20:00"; empty = day off), also while it is not right yet. No React Native
 * here, so it is tested in Vitest (test/hours.test.ts). The server checks everything again.
 */

export type Interval = { start: string; end: string };

/** The day's hours as the field shows them: "09:00–14:00, 15:00–20:00"; "" = day off. */
export function hoursInput(intervals: Interval[]): string {
  return intervals.map((i) => `${i.start}–${i.end}`).join(', ');
}

/** "9", "9:30", "09:30", "24" → minutes from midnight (up to 24:00); otherwise null. */
function clock(text: string): number | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Reads one day: "9-14, 15-20", "09:00–14:00" … → sorted intervals; "" → [] (day off).
 * null when it cannot be read, an interval ends before it starts or two overlap (max 6).
 */
export function parseDayHours(text: string): Interval[] | null {
  const value = text.trim();
  if (!value) return [];
  const parts = value.split(/[,;]/).map((p) => p.trim());
  if (parts.length > 6) return null;
  const read: { start: number; end: number }[] = [];
  for (const part of parts) {
    const [a, b, ...rest] = part.split(/\s*[-–—]\s*/);
    if (a === undefined || b === undefined || rest.length > 0) return null;
    const start = clock(a);
    const end = clock(b);
    if (start === null || end === null || start >= end) return null;
    read.push({ start, end });
  }
  read.sort((x, y) => x.start - y.start);
  for (let i = 1; i < read.length; i++) {
    if (read[i]!.start < read[i - 1]!.end) return null;
  }
  return read.map((r) => ({ start: hhmm(r.start), end: hhmm(r.end) }));
}

/** One day as the screen shows it: from, to and the breaks between the shifts. */
export type DayHours = Interval & { breaks: Interval[] };

/** Hours for a day that starts working when no other day can be an example. */
export const DEFAULT_HOURS = '09:00–17:00';

/** null = a day off (or text that cannot be read). Hours in the wrong order are kept as they are. */
export function splitDay(text: string): DayHours | null {
  const shifts =
    parseDayHours(text) ??
    text.split(', ').map((part) => {
      const m = /^(\d{2}:\d{2})–(\d{2}:\d{2})$/.exec(part);
      return m && { start: m[1]!, end: m[2]! };
    });
  const read = shifts.filter((shift) => shift !== null);
  const first = read[0];
  if (!first || read.length !== shifts.length) return null;
  return {
    start: first.start,
    end: read[read.length - 1]!.end,
    breaks: read.slice(1).map((shift, i) => ({ start: read[i]!.end, end: shift.start })),
  };
}

export function joinDay({ start, end, breaks }: DayHours): string {
  const sorted = [...breaks].sort((a, b) => a.start.localeCompare(b.start));
  return hoursInput(
    [...sorted, null].map((pause, i) => ({
      start: i === 0 ? start : sorted[i - 1]!.end,
      end: pause ? pause.start : end,
    })),
  );
}

/** Adds a break; null when it does not fit inside the working hours or meets another break. */
export function addBreak(text: string, pause: Interval): string | null {
  const day = splitDay(text);
  if (!day || pause.start >= pause.end) return null;
  const next = joinDay({ ...day, breaks: [...day.breaks, pause] });
  return parseDayHours(next) ? next : null;
}

/**
 * "Jak w poniedziałek": Monday's from and to on every day that works. Days off stay days off,
 * and each day keeps its own breaks.
 */
export function likeMonday(inputs: Record<number, string>): Record<number, string> {
  const monday = splitDay(inputs[1] ?? '');
  if (!monday) return inputs;
  const next = { ...inputs };
  for (let weekday = 2; weekday <= 7; weekday++) {
    const day = splitDay(inputs[weekday] ?? '');
    if (day) next[weekday] = joinDay({ ...day, start: monday.start, end: monday.end });
  }
  return next;
}

/** The fields for Monday to Sunday, from the hours the server gave. */
export function weekInputs(hours: Pick<WorkingHours, 'weekly'>): Record<number, string> {
  const inputs: Record<number, string> = {};
  for (let weekday = 1; weekday <= 7; weekday++) {
    inputs[weekday] = hoursInput(hours.weekly?.find((d) => d.weekday === weekday)?.intervals ?? []);
  }
  return inputs;
}

/** The request body (days off are left out), or the first day that cannot be read. */
export function weeklyBody(
  inputs: Record<number, string>,
):
  | { ok: true; days: { weekday: number; intervals: Interval[] }[] }
  | { ok: false; weekday: number } {
  const days: { weekday: number; intervals: Interval[] }[] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const intervals = parseDayHours(inputs[weekday] ?? '');
    if (intervals === null) return { ok: false, weekday };
    if (intervals.length > 0) days.push({ weekday, intervals });
  }
  return { ok: true, days };
}

/** Specialists still working at the salon, in the salon's order. */
export function teamForHours(staff: StaffList): StaffList {
  return staff
    .filter((s) => s.active)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName));
}

/**
 * Task 335: "Dzień specjalny" — the hours of one date replace the weekly hours that day
 * ("10:00–14:00"). The server needs at least one interval: a whole day off is "Dodaj wolne".
 */
export function specialBody(
  text: string,
): { ok: true; intervals: Interval[] } | { ok: false; problem: 'empty' | 'bad' } {
  const intervals = parseDayHours(text);
  if (intervals === null) return { ok: false, problem: 'bad' };
  if (intervals.length === 0) return { ok: false, problem: 'empty' };
  return { ok: true, intervals };
}

/** The field for a date: its special hours if it already has them, otherwise empty. */
export function specialInput(hours: Pick<WorkingHours, 'overrides'>, date: string): string {
  return hoursInput(hours.overrides?.find((o) => o.date === date)?.intervals ?? []);
}

/**
 * Task 338: time off for a part of one day ("12:00–15:00" on 2026-12-24) as the API wants it,
 * location-local. Exactly one interval; null when it cannot be read.
 */
export function hoursOff(date: string, text: string): { start: string; end: string } | null {
  const intervals = parseDayHours(text);
  if (!intervals || intervals.length !== 1) return null;
  const [only] = intervals as [Interval];
  // "24:00" is the end of the day: the next day's midnight.
  if (only.end === '24:00') {
    const wholeDay = daysOff(date, date);
    return wholeDay && { start: `${date}T${only.start}`, end: wholeDay.end };
  }
  if (!isScheduleDate(date)) return null;
  return { start: `${date}T${only.start}`, end: `${date}T${only.end}` };
}

/** A dated interval must use clock times that actually exist in the salon. */
export function hasLocalEndpoints(date: string, interval: Interval, timezone: string): boolean {
  if (!timezone || !salonFormatter(timezone, {})) return false;
  const endDate = interval.end === '24:00' ? addDays(date, 1) : date;
  const endTime = interval.end === '24:00' ? '00:00' : interval.end;
  return (
    localToIso(date, interval.start, timezone).startsWith(`${date}T${interval.start}:`) &&
    localToIso(endDate, endTime, timezone).startsWith(`${endDate}T${endTime}:`)
  );
}

/** Server shifts must be sortable as HH:mm, with 24:00 only at the end. */
export function isWorkingInterval(shift: Interval): boolean {
  const valid = (time: string) =>
    typeof time === 'string' && /^\d{2}:\d{2}$/.test(time) && clock(time) !== null;
  return !!shift && valid(shift.start) && valid(shift.end) && shift.start < shift.end;
}

/** Check the whole break against this date's shifts, including adjacent intervals. */
export function scheduledBreak(hours: WorkingHours, date: string, text: string) {
  const range = hoursOff(date, text);
  if (!range) return { ok: false, problem: 'invalid' } as const;
  const start = range.start.slice(11);
  const end = range.end.startsWith(date) ? range.end.slice(11) : '24:00';
  if (!hasLocalEndpoints(date, { start, end }, hours.timezone)) {
    return { ok: false, problem: 'invalid' } as const;
  }
  const weekday = new Date(date).getUTCDay() || 7;
  const shifts =
    hours.overrides?.find((day) => day.date === date) ??
    hours.weekly?.find((day) => day.weekday === weekday);
  let covered = start;
  const intervals = (shifts?.intervals ?? [])
    .filter(isWorkingInterval)
    .sort((a, b) => a.start.localeCompare(b.start));
  for (const shift of intervals) {
    if (shift.start > covered) break;
    if (shift.end > covered) covered = shift.end;
    if (covered >= end) return { ok: true, range } as const;
  }
  return { ok: false, problem: 'outside' } as const;
}

export type TimeOffDraft = {
  from: string;
  to: string;
  part: string | null;
  note: string;
  /** false = no day has been picked in the calendar yet. */
  picked?: boolean;
};

/** Whole days: the first tap is the first day, a later second one the last, a third starts anew. */
export function pickDate(form: TimeOffDraft, date: string): TimeOffDraft {
  const extend =
    form.part === null && form.picked !== false && form.from === form.to && date > form.from;
  return { ...form, from: extend ? form.from : date, to: date, picked: true };
}

// The API moves a nonexistent midnight forward by the clock gap.
function resolveTimeOff(range: { start: string; end: string }, timezone: string) {
  const resolve = (local: string) => localToIso(local.slice(0, 10), local.slice(11), timezone);
  const start = resolve(range.start);
  const end = resolve(range.end);
  return {
    startsAt: Date.parse(start),
    endsAt: Date.parse(end),
    start: start.slice(0, 16),
    end: end.slice(0, 16),
  };
}

export function timeOffRange(hours: WorkingHours, form: TimeOffDraft) {
  if (form.part !== null) return scheduledBreak(hours, form.from, form.part);
  const range = daysOff(form.from, form.to);
  const invalid = { ok: false, problem: 'badRange' } as const;
  if (!range || !hours.timezone || !salonFormatter(hours.timezone, {})) return invalid;
  const { start, end, startsAt, endsAt } = resolveTimeOff(range, hours.timezone);
  // Match the API's 366-day limit in local calendar days, including the final day off.
  const limit = addDays(start.slice(0, 10), 366) + start.slice(10);
  if (endsAt <= startsAt || end > limit) return invalid;
  return { ok: true, range } as const;
}

/** A retry can find the original absence even if the phone lost the response to its POST. */
export function matchesTimeOff(
  off: Pick<TimeOff, 'start' | 'end' | 'note'>,
  body: { start: string; end: string; note?: string },
): boolean {
  return off.start === body.start && off.end === body.end && (off.note ?? '') === (body.note ?? '');
}

/** The API resolves a repeated clock time to its first occurrence in the salon. */
export function timeOffStatus(
  existing: TimeOff[],
  body: { start: string; end: string; note?: string },
  timezone: string,
): 'saved' | 'overlap' | 'available' {
  const resolved = resolveTimeOff(body, timezone);
  const { startsAt: start, endsAt: end } = resolved;
  const normalized = { ...body, start: resolved.start, end: resolved.end };
  let overlap = false;
  for (const off of existing) {
    const offStart = Date.parse(off.startsAt);
    const offEnd = Date.parse(off.endsAt);
    if (start === offStart && end === offEnd && matchesTimeOff(off, normalized)) return 'saved';
    if (start < offEnd && offStart < end) overlap = true;
  }
  return overlap ? 'overlap' : 'available';
}
