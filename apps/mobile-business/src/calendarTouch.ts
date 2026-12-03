import type { BusinessApi, Calendar, TimeBlock } from './api';
import { localToIso, shiftTime } from './blocks';
import { timeIn, todayIn } from './day';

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
      (Math.floor(span.start / step) + 1) * step,
      Math.round((span.end + delta) / step) * step,
    ),
  );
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
    if (!Number.isFinite(Date.parse(startIso)) || !Number.isFinite(Date.parse(endIso))) return;
    const first = todayIn(tz, new Date(startIso)),
      last = todayIn(tz, new Date(Date.parse(endIso) - 1));
    if (date < first || date > last) return;
    const start = first < date ? 0 : minutes(timeIn(startIso, tz));
    const end = todayIn(tz, new Date(endIso)) > date ? 1440 : minutes(timeIn(endIso, tz));
    if (!Number.isFinite(start + end)) return;
    const whole =
      first === date &&
      last === date &&
      (end - start) * 60000 === Date.parse(endIso) - Date.parse(startIso) &&
      Date.parse(localToIso(date, clock(start), tz)) === Date.parse(startIso);
    items.push({ ...item, start: Math.min(start, end), end: Math.max(end, start + 1), whole });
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
  for (const shift of shifts) {
    let cursor = shift.start;
    const gap = (end: number) => {
      const start = Math.ceil(cursor / step) * step,
        until = Math.floor(end / step) * step;
      if (until > start) gaps.push({ start, end: until });
    };
    for (const item of [...items].sort((a, b) => a.start - b.start)) {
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
