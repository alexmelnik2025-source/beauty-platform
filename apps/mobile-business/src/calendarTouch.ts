import type { BusinessApi, Calendar, TimeBlock } from './api';
import { blockRange, localToIso, shiftTime } from './blocks';
import { timeIn, todayIn } from './day';
import { salonNow } from './openNow';

export type Span = { start: number; end: number };
export type CalendarSelection = Span & { date: string; staffId: string; step: number };
export type CalendarAction = 'block' | 'visit';
export type GridItem = Span & {
  id: string;
  title: string;
  kind: 'visit' | 'block' | 'busy';
  visit?: Calendar['appointments'][number];
  block?: TimeBlock;
  off?: NonNullable<Calendar['timeOff']>[number];
  whole: boolean;
};

/** Suffix of the row for the cleanup time that follows a visit. */
export const BUFFER = '-buffer';

export function minutes(clock: string) {
  if (clock === '24:00') return 1440;
  if (typeof clock !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock)) return NaN;
  const [h, m] = clock.split(':').map(Number);
  return h! * 60 + m!;
}

export function validSpan({ start, end }: Span) {
  return Number.isFinite(start) && Number.isFinite(end) && start < end;
}

export const clock = (minute: number) => shiftTime('00:00', minute);
export function salonStep(value: number | undefined) {
  return value && [5, 10, 15, 30].includes(value) ? value : 15;
}
export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end;
}
/** Cleanup can extend a visit, but a missing or invalid value must never shorten it. */
export function occupiedUntil(visit: Calendar['appointments'][number]) {
  return Date.parse(visit.blockedUntil) > Date.parse(visit.end) ? visit.blockedUntil : visit.end;
}

/**
 * Check the destination interval including the cleanup time following the visit. As on the server,
 * a block may already lie over the visit: only the time that the change adds must be free of
 * blocks. A shorter visit adds nothing, a visit at another time or specialist adds all of it.
 */
export function visitConflicts(
  calendar: Calendar,
  visit: Calendar['appointments'][number],
  newEnd: string,
  newStart = visit.start,
  staffId = visit.staff?.id,
) {
  const end = Date.parse(newEnd);
  const buffer = Date.parse(occupiedUntil(visit)) - Date.parse(visit.end);
  const occupied = { start: Date.parse(newStart), end: end + buffer };
  const conflicts = (start: string, until: string, taken = occupied) =>
    overlaps(taken, { start: Date.parse(start), end: Date.parse(until) });
  const from = Date.parse(visit.start);
  const until = Date.parse(visit.end);
  let added = [occupied];
  if (staffId === visit.staff?.id && occupied.start <= from && end >= until)
    added = [
      ...(occupied.start < from ? [{ start: occupied.start, end: from }] : []),
      ...(end > until ? [{ start: until, end: occupied.end }] : []),
    ];
  else if (staffId === visit.staff?.id && occupied.start >= from && end <= until) added = [];
  return (
    calendar.appointments.some(
      (other) =>
        other.id !== visit.id &&
        other.staff?.id === staffId &&
        !['cancelled', 'expired'].includes(other.status) &&
        conflicts(other.start, occupiedUntil(other)),
    ) ||
    calendar.blocks?.some(
      (block) =>
        !block.deleted &&
        (!block.staffId || block.staffId === staffId) &&
        added.some((taken) => conflicts(block.start, block.end, taken)),
    ) ||
    calendar.linkedBusy?.some((b) => b.staffId === staffId && conflicts(b.start, b.end)) ||
    calendar.timeOff?.some((off) => off.staffId === staffId && conflicts(off.start, off.end)) ||
    false
  );
}
/** Length of the block that a hold on a free place lifts. */
const SLOT_MINUTES = 60;
/**
 * Keep the new block inside one free range: the one under `start`, else the nearest (the earlier
 * of two equally near). A range shorter than the block shortens it.
 */
export function placeSlot(gaps: Span[], start: number, step: number): Span | null {
  if (!Number.isFinite(start)) return null;
  const at = Math.round(start / step) * step;
  let best: Span | null = null;
  let nearest = Infinity;
  for (const gap of gaps) {
    // The end is exclusive, so the last start in a range is one step before it.
    const distance = Math.max(gap.start - at, at - (gap.end - step), 0);
    if (distance >= nearest) continue;
    nearest = distance;
    best = gap;
  }
  if (!best) return null;
  const length = Math.min(SLOT_MINUTES, best.end - best.start);
  const from = Math.max(best.start, Math.min(best.end - length, at));
  return { start: from, end: from + length };
}
/**
 * The new block while a finger holds it: its lower edge is at the finger, so the hand does not
 * cover the block and its time (owner, 28.12.2026). Free ranges are chosen as in `placeSlot`.
 */
export function slotAbove(gaps: Span[], finger: number, step: number): Span | null {
  if (!Number.isFinite(finger)) return null;
  const at = Math.round(finger / step) * step;
  let best: Span | null = null;
  let nearest = Infinity;
  for (const gap of gaps) {
    const distance = Math.max(gap.start + step - at, at - gap.end, 0);
    if (distance >= nearest) continue;
    nearest = distance;
    best = gap;
  }
  if (!best) return null;
  const length = Math.min(SLOT_MINUTES, best.end - best.start);
  const end = Math.max(best.start + length, Math.min(best.end, at));
  return { start: end - length, end };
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
      title: visit.service?.name ?? '',
      kind: visit.status === 'held' ? 'busy' : 'visit',
      visit,
    });
    const until = occupiedUntil(visit);
    if (until !== visit.end)
      add(visit.end, until, {
        id: visit.id + BUFFER,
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
  for (const busy of calendar.linkedBusy ?? []) {
    if (busy.staffId === staffId)
      add(busy.start, busy.end, {
        id: `linked-${busy.staffId}-${busy.start}-${busy.end}`,
        title: blockLabel,
        kind: 'busy',
      });
  }
  for (const off of calendar.timeOff ?? []) {
    if (off.staffId === staffId)
      add(off.start, off.end, { id: off.id, title: absenceLabel, kind: 'busy', off });
  }
  return items;
}

type HoursItem = Span & Pick<GridItem, 'visit' | 'kind'> & { id?: string };

/** An absence or a block that starts or ends at midnight: "all day", or one of several days. */
const toMidnight = (item: HoursItem) =>
  item.kind !== 'visit' &&
  !item.visit &&
  !item.id?.endsWith(BUFFER) &&
  (item.start === 0 || item.end === 1440);

/**
 * The hours a day shows: work, visits and shorter blocks, in whole hours. A day off must not
 * stretch the calendar to 00:00–24:00 (owner, 28.12.2026). When only such a day off is left, a
 * usual working day is shown. Null when there is nothing at all.
 */
export function gridHours(
  columns: { shifts: Span[]; items: HoursItem[] }[],
): { begin: number; finish: number } | null {
  const items = columns.flatMap((c) => c.items);
  const spans = [
    ...columns.flatMap((c) => c.shifts).filter(validSpan),
    ...items.filter((item) => !toMidnight(item)),
  ];
  if (!spans.length) return items.length ? { begin: 9 * 60, finish: 18 * 60 } : null;
  return {
    begin: Math.floor(Math.min(...spans.map((s) => s.start)) / 60) * 60,
    finish: Math.ceil(Math.max(...spans.map((s) => s.end)) / 60) * 60,
  };
}

export type Lane = { index: number; count: number };
/**
 * Overlapping items share the column in equal lanes, blocked time first and visits after it.
 * The cleanup buffer stays in the lane of its visit. The order of `items` does not change.
 */
export function layoutLanes<T extends Pick<GridItem, 'id' | 'kind' | 'visit'> & Span>(items: T[]) {
  const lanes = new Map<T, Lane>();
  const units: (Span & { items: T[]; right: boolean })[] = [];
  const owner = (item: T) =>
    item.id.endsWith(BUFFER)
      ? items.find((o) => o.visit && o.id + BUFFER === item.id && o.end === item.start)
      : undefined;
  for (const item of items) {
    if (owner(item)) continue;
    const buffer = items.find((other) => owner(other) === item);
    units.push({
      start: item.start,
      end: buffer?.end ?? item.end,
      items: buffer ? [item, buffer] : [item],
      right: !!item.visit || item.id.endsWith(BUFFER),
    });
  }
  units.sort((a, b) => a.start - b.start || b.end - a.end);
  let group: typeof units = [];
  let until = -Infinity;
  function close() {
    const placed: { item: T; index: number }[] = [];
    let count = 0;
    for (const right of [false, true]) {
      const ends: number[] = [];
      for (const unit of group) {
        if (unit.right !== right) continue;
        const free = ends.findIndex((end) => end <= unit.start);
        const index = free < 0 ? ends.length : free;
        ends[index] = unit.end;
        for (const item of unit.items) placed.push({ item, index: count + index });
      }
      count += ends.length;
    }
    for (const { item, index } of placed) lanes.set(item, { index, count });
    group = [];
  }
  for (const unit of units) {
    if (unit.start >= until) close();
    group.push(unit);
    until = Math.max(until, unit.end);
  }
  close();
  return lanes;
}

/** Gaps are exclusive at the end. Merge overlapping busy ranges before offering a start. */
export function freeRanges(shifts: Span[], items: Span[], step: number): Span[] {
  const gaps: Span[] = [];
  const sorted = [...items].sort((a, b) => a.start - b.start);
  for (const shift of shifts) {
    if (!validSpan(shift)) continue;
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
  changes: {
    start?: string;
    end?: string;
    staffId?: string | null;
    reason?: string | null;
    /** Cover visits after the warning; without it: 409 APPOINTMENTS_IN_THE_WAY. */
    allowAppointments?: boolean;
  },
) {
  const path = [org, location, block.id].map(encodeURIComponent);
  return api['authed']<TimeBlock>(
    'PATCH',
    `/v1/organizations/${path[0]}/locations/${path[1]}/time-blocks/${path[2]}`,
    { version: block.version, ...changes },
  );
}
