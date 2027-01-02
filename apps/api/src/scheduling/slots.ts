import { datesBetween, instantToLocal, isoWeekday, zonedToInstant } from './time';

const MINUTE_MS = 60_000;

/**
 * Appointment statuses that keep the specialist's chair until `blockedUntil`: confirmed bookings
 * and visits already marked "came" (the mark may be set the moment the visit starts, so the rest
 * of its planned time must stay taken). Live holds are busy too, but only until they expire, so
 * they are matched separately. Cancelled, no-show and expired rows are free time.
 */
export const BUSY_STATUSES: ('confirmed' | 'completed')[] = ['confirmed', 'completed'];

/** Minutes after local midnight, end exclusive. */
export interface LocalInterval {
  startMinute: number;
  endMinute: number;
}

/** Half-open instant range [start, end). */
export interface InstantRange {
  start: number;
  end: number;
}

export interface StaffSchedule {
  staffId: string;
  /** Weekly template by ISO weekday (1–7). */
  weekly: Map<number, LocalInterval[]>;
  /** Special hours by local date; replace the weekly template for that date. */
  overrides: Map<string, LocalInterval[]>;
  /** Vacations, blocked time and (from task 4) existing appointments incl. their buffer. */
  busy: InstantRange[];
}

export interface SlotQuery {
  timeZone: string;
  /** Local dates, inclusive. */
  from: string;
  to: string;
  durationMinutes: number;
  bufferMinutes: number;
  stepMinutes: number;
  /** Slots starting before this instant are not offered (now + minimum lead time). */
  earliestStart: number;
  /** Slots starting at or after this instant are not offered (booking horizon). */
  latestStart: number;
}

export interface Slot {
  /** Instant, ISO 8601 UTC. */
  start: string;
  /** Local date and wall-clock time at the location. */
  date: string;
  time: string;
  staffIds: string[];
  /** Leaves no useless gap, whoever of `staffIds` takes it. Only when it was asked for. */
  handy?: boolean;
}

function overlaps(a: InstantRange, b: InstantRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Free start times for one staff member.
 * A slot is offered only if the service AND its buffer fit inside working hours
 * and touch no busy range. Working intervals are converted to instants first,
 * then stepped in real minutes, so daylight-saving days have no slot in the
 * skipped hour; a wall-clock time that occurs twice (autumn) is offered once.
 * Hours that touch (09–12 and 12–17) have no break: a visit may run from one into the other.
 */
export function staffSlots(schedule: StaffSchedule, query: SlotQuery): number[] {
  const occupyMs = (query.durationMinutes + query.bufferMinutes) * MINUTE_MS;
  const stepMs = query.stepMinutes * MINUTE_MS;
  const result: number[] = [];

  for (const date of datesBetween(query.from, query.to)) {
    const intervals = schedule.overrides.get(date) ?? schedule.weekly.get(isoWeekday(date)) ?? [];
    const seenLabels = new Set<string>();

    const sorted = [...intervals].sort((a, b) => a.startMinute - b.startMinute);
    for (const [i, interval] of sorted.entries()) {
      let endMinute = interval.endMinute;
      for (const next of sorted.slice(i + 1)) {
        if (next.startMinute > endMinute) break;
        endMinute = Math.max(endMinute, next.endMinute);
      }
      const workStart = zonedToInstant(date, interval.startMinute, query.timeZone);
      const ownEnd = zonedToInstant(date, interval.endMinute, query.timeZone);
      const workEnd = zonedToInstant(date, endMinute, query.timeZone);

      // Each interval keeps its own grid of starts, so the times offered before stay the same.
      for (let start = workStart; start < ownEnd && start + occupyMs <= workEnd; start += stepMs) {
        if (start < query.earliestStart || start >= query.latestStart) continue;
        const candidate = { start, end: start + occupyMs };
        if (schedule.busy.some((busy) => overlaps(candidate, busy))) continue;

        const label = instantToLocal(start, query.timeZone).time;
        if (seenLabels.has(label)) continue; // repeated hour when clocks go back
        seenLabels.add(label);
        result.push(start);
      }
    }
  }
  return result;
}

/** The free stretches of the days asked for: working hours without breaks and busy time. */
function freeStretches(schedule: StaffSchedule, query: SlotQuery): InstantRange[] {
  const busy = [...schedule.busy].sort((a, b) => a.start - b.start);
  const free: InstantRange[] = [];
  for (const date of datesBetween(query.from, query.to)) {
    const intervals = schedule.overrides.get(date) ?? schedule.weekly.get(isoWeekday(date)) ?? [];
    const work: LocalInterval[] = [];
    for (const interval of [...intervals].sort((a, b) => a.startMinute - b.startMinute)) {
      const last = work.at(-1);
      if (last && interval.startMinute <= last.endMinute)
        last.endMinute = Math.max(last.endMinute, interval.endMinute);
      else work.push({ ...interval });
    }
    for (const { startMinute, endMinute } of work) {
      let from = zonedToInstant(date, startMinute, query.timeZone);
      const end = zonedToInstant(date, endMinute, query.timeZone);
      for (const taken of busy) {
        if (taken.end <= from || taken.start >= end) continue;
        if (taken.start > from) free.push({ start: from, end: taken.start });
        from = Math.max(from, taken.end);
      }
      if (from < end) free.push({ start: from, end });
    }
  }
  return free;
}

/**
 * Owner 02.01.2027, "Najpierw wygodne": of these free times, the ones after which no gap is left
 * that nobody could book — shorter than the specialist's shortest service with its cleaning, or
 * long enough but off the salon's grid of times. What is lost anyway, before the first or after
 * the last time of a free stretch, does not count against a time.
 */
export function handyStarts(
  schedule: StaffSchedule,
  query: SlotQuery,
  starts: number[],
  shortestMinutes = query.durationMinutes + query.bufferMinutes,
): Set<number> {
  const occupyMs = (query.durationMinutes + query.bufferMinutes) * MINUTE_MS;
  const stepMs = query.stepMinutes * MINUTE_MS;
  const shortestMs = shortestMinutes * MINUTE_MS;
  const handy = new Set<number>();
  for (const free of freeStretches(schedule, query)) {
    const inside = starts.filter((start) => start >= free.start && start + occupyMs <= free.end);
    const first = inside[0];
    const last = inside.at(-1);
    if (first === undefined || last === undefined) continue;
    for (const start of inside) {
      const before = start === first || start - first >= shortestMs;
      const next = first + Math.ceil((start + occupyMs - first) / stepMs) * stepMs;
      const after = start === last || next + shortestMs <= free.end;
      if (before && after) handy.add(start);
    }
  }
  return handy;
}

/** Merges per-staff slots into one sorted list; each slot lists who is free. */
export function mergeSlots(
  schedules: StaffSchedule[],
  query: SlotQuery,
  /** Minutes of each specialist's shortest service with its cleaning: marks the handy times. */
  shortest?: ReadonlyMap<string, number>,
): Slot[] {
  const byStart = new Map<number, string[]>();
  const awkward = new Set<number>();
  for (const schedule of schedules) {
    const starts = staffSlots(schedule, query);
    const handy = shortest && handyStarts(schedule, query, starts, shortest.get(schedule.staffId));
    for (const start of starts) {
      const staff = byStart.get(start) ?? [];
      staff.push(schedule.staffId);
      byStart.set(start, staff);
      if (handy && !handy.has(start)) awkward.add(start);
    }
  }
  return [...byStart.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, staffIds]) => {
      const local = instantToLocal(start, query.timeZone);
      return {
        start: new Date(start).toISOString(),
        date: local.date,
        time: local.time,
        staffIds,
        ...(shortest && !awkward.has(start) ? { handy: true } : {}),
      };
    });
}
