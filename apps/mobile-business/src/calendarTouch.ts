import type { BusinessApi, Calendar, TimeBlock } from './api';
import { blockRange, localToIso, shiftTime } from './blocks';
import { timeIn, todayIn } from './day';
import { salonNow } from './openNow';

export type Span = { start: number; end: number };
export type CalendarSelection = Span & { date: string; staffId: string; step: number };
export type CalendarAction = 'block' | 'absence' | 'visit';
export type GridItem = Span & {
  id: string;
  title: string;
  kind: 'visit' | 'block' | 'busy';
  visit?: Calendar['appointments'][number];
  block?: TimeBlock;
  whole: boolean;
};

export function minutes(clock: string) {
  const [h, m] = clock.split(':').map(Number);
  return h! * 60 + m!;
}
export const clock = (minute: number) => shiftTime('00:00', minute);
export function salonStep(value: number | undefined) {
  return value && [5, 10, 15, 30].includes(value) ? value : 15;
}
export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end;
}
/** Check the destination interval including the cleanup time following the visit. */
export function visitConflicts(
  calendar: Calendar,
  visit: Calendar['appointments'][number],
  newEnd: string,
  newStart = visit.start,
  staffId = visit.staff?.id,
) {
  const end = Date.parse(newEnd);
  const buffer = Math.max(0, Date.parse(visit.blockedUntil ?? visit.end) - Date.parse(visit.end));
  const occupied = { start: Date.parse(newStart), end: end + buffer };
  const conflicts = (start: string, until: string) =>
    overlaps(occupied, { start: Date.parse(start), end: Date.parse(until) });
  return (
    calendar.appointments.some(
      (other) =>
        other.id !== visit.id &&
        other.staff?.id === staffId &&
        !['cancelled', 'expired'].includes(other.status) &&
        conflicts(other.start, other.blockedUntil ?? other.end),
    ) ||
    calendar.blocks?.some(
      (block) =>
        !block.deleted &&
        (!block.staffId || block.staffId === staffId) &&
        conflicts(block.start, block.end),
    ) ||
    calendar.timeOff?.some((off) => off.staffId === staffId && conflicts(off.start, off.end)) ||
    false
  );
}
export function selectRange(anchor: number, cursor: number, step: number, free: Span): Span {
  const snap = (n: number) => Math.round(n / step) * step;
  const point = Math.max(free.start, Math.min(free.end - step, snap(anchor)));
  const other = Math.max(free.start, Math.min(free.end, snap(cursor)));
  if (other === point)
    return { start: point, end: Math.min(free.end, point + (cursor === anchor ? 60 : step)) };
  return { start: Math.min(point, other), end: Math.max(point, other) };
}
export function shiftStart(span: Span, start: number): Span {
  const duration = span.end - span.start;
  const next = Math.max(0, Math.min(1440 - duration, start));
  return { start: next, end: next + duration };
}
export function resizeEnd(span: Span, delta: number, step: number) {
  return Math.min(
    1440,
    Math.max(
      (Math.ceil(span.start / step) + 1) * step,
      Math.round((span.end + delta) / step) * step,
    ),
  );
}

/** Missing wall-clock minutes on a spring-forward day cannot be selected in the grid. */
export function skippedMinutes(date: string, timeZone: string): Span | null {
  // Start before local midnight even in zones east of UTC and at midnight transitions.
  const before = salonNow(Date.parse(date) - 86_400_000, timeZone);
  const change = before?.nextClockChange();
  if (!before || !change || change.after <= change.before) return null;
  const dayStart = (Date.parse(date) - Date.parse(before.date)) / 60_000;
  const start = Math.max(0, change.before - dayStart);
  const end = Math.min(1440, change.after - dayStart);
  return start < end ? { start, end } : null;
}

/** A drag must save the displayed local times and a move must preserve elapsed duration. */
export function gridEditRange(
  date: string,
  timeZone: string,
  next: Span,
  skipped: Span | null,
  moveDuration?: number,
) {
  if (
    skipped &&
    ((next.start >= skipped.start && next.start < skipped.end) ||
      (next.end > skipped.start && next.end < skipped.end))
  )
    return null;
  const range = blockRange(date, clock(next.start), clock(next.end), timeZone);
  if (
    range &&
    moveDuration !== undefined &&
    Date.parse(range.end) - Date.parse(range.start) !== moveDuration * 60_000
  )
    return null;
  return range;
}

/** Clip instants to the visible salon day. Never edit a clipped or ambiguous wall-clock span. */
export function gridItems(
  calendar: Calendar,
  date: string,
  staffId: string,
  blockLabel: string,
  absenceLabel: string,
): GridItem[] {
  const tz = calendar.location.timezone;
  const items: GridItem[] = [];
  function add(startIso: string, endIso: string, item: Omit<GridItem, keyof Span | 'whole'>) {
    const from = Date.parse(startIso);
    const until = Date.parse(endIso);
    if (!(until > from)) return;
    const first = todayIn(tz, new Date(from));
    const last = todayIn(tz, new Date(until - 1));
    if (date < first || date > last) return;
    if (first < date && date < last) {
      items.push({ ...item, start: 0, end: 1440, whole: false });
      return;
    }
    const start = first < date ? 0 : minutes(timeIn(startIso, tz));
    // The last occupied minute can precede a clock change or the next local midnight.
    const end = last > date ? 1440 : minutes(timeIn(new Date(until - 1).toISOString(), tz)) + 1;
    if (!Number.isFinite(start + end)) return;
    const clippedFrom = first < date ? Date.parse(localToIso(date, '00:00', tz)) : from;
    const clippedUntil = last > date ? Date.parse(localToIso(date, '24:00', tz)) : until;
    if ((end - start) * 60_000 < clippedUntil - clippedFrom) {
      // The clock moved back. Both sides of the change occupy the same wall-clock grid.
      const change = salonNow(clippedFrom, tz)?.nextClockChange();
      if (change && change.after < change.before) {
        if (end < start) {
          items.push({ ...item, start, end: change.before, whole: false });
          items.push({ ...item, start: change.after, end, whole: false });
        } else {
          items.push({
            ...item,
            start: Math.min(start, change.after),
            end: Math.max(end, change.before),
            whole: false,
          });
        }
        return;
      }
    }
    const whole =
      first === date &&
      last === date &&
      (end - start) * 60_000 === until - from &&
      Date.parse(localToIso(date, clock(start), tz)) === from &&
      Date.parse(localToIso(date, clock(end), tz)) === until;
    items.push({ ...item, start, end, whole });
  }
  for (const visit of calendar.appointments) {
    if (visit.staff?.id !== staffId || ['cancelled', 'expired'].includes(visit.status)) continue;
    add(visit.start, visit.end, {
      id: visit.id,
      title: visit.service.name,
      kind: visit.status === 'held' ? 'busy' : 'visit',
      visit,
    });
    if (Date.parse(visit.blockedUntil) > Date.parse(visit.end))
      add(visit.end, visit.blockedUntil, {
        id: visit.id + '-buffer',
        title: blockLabel,
        kind: 'busy',
      });
  }
  for (const block of calendar.blocks ?? []) {
    if (!block.deleted && (!block.staffId || block.staffId === staffId))
      add(block.start, block.end, {
        id: block.id,
        title: block.reason || blockLabel,
        kind: 'block',
        block,
      });
  }
  for (const off of calendar.timeOff ?? []) {
    if (off.staffId === staffId)
      add(off.start, off.end, { id: off.id, title: absenceLabel, kind: 'busy' });
  }
  return items;
}

/** Gaps are exclusive at the end. Merge overlapping busy ranges before offering a start. */
export function freeRanges(shifts: Span[], items: Span[], step: number): Span[] {
  const gaps: Span[] = [];
  const sorted = [...items].sort((a, b) => a.start - b.start);
  for (const shift of shifts) {
    let cursor = shift.start;
    const gap = (end: number) => {
      const start = Math.ceil(cursor / step) * step,
        until = Math.floor(end / step) * step;
      if (until > start) gaps.push({ start, end: until });
    };
    for (const item of sorted) {
      if (!overlaps(shift, item)) continue;
      gap(item.start);
      cursor = Math.max(cursor, item.end);
    }
    gap(shift.end);
  }
  return gaps;
}

// Reuse the session-aware transport for this existing endpoint while api.ts belongs to another stream.
export function updateCalendarBlock(
  api: BusinessApi,
  org: string,
  location: string,
  block: TimeBlock,
  changes: { start?: string; end?: string; staffId?: string | null; reason?: string | null },
) {
  const path = [org, location, block.id].map(encodeURIComponent);
  return api['authed']<TimeBlock>(
    'PATCH',
    `/v1/organizations/${path[0]}/locations/${path[1]}/time-blocks/${path[2]}`,
    { version: block.version, ...changes },
  );
}
