import { dayAndMonth } from './american';
import { serverNow } from './serverClock';
import type { BusinessApi, TimeBlock, PermissionCatalog, StaffList, TimeBlockList } from './api';
import { addDays, forLastTimeZone, isScheduleDate, salonFormatter, timeIn, todayIn } from './day';
import { fill, type Dictionary } from './i18n';

/** Blocked time of the day calendar (a break, a meeting, the salon closed) — plain functions. */

export type DayBlock = {
  id: string;
  start: string;
  end: string;
  /** null = the whole salon */
  staffId: string | null;
  staff: string | null;
  reason: string | null;
  /** Task 342: blocks made together as "every week"; null = a single block. */
  seriesId: string | null;
};

/** Blocks that touch this day, in time order; a block over midnight shows its local times. */
export function blocksOfDay(
  blocks: TimeBlockList,
  staff: StaffList,
  date: string,
  timeZone: string,
): DayBlock[] {
  const names = new Map(staff.map((s) => [s.id, s.displayName]));
  // The end is exclusive, even when it falls exactly at local midnight.
  return blocks
    .flatMap((b) => {
      if (!b || b.deleted) return [];
      const start = Date.parse(b.start);
      const end = Date.parse(b.end);
      if (!(start < end)) return [];
      const first = todayIn(timeZone, new Date(start));
      if (first > date || todayIn(timeZone, new Date(end - 1)) < date) return [];
      return [{ b, first, start }];
    })
    .sort((a, b) => a.start - b.start)
    .map(({ b, first }) => ({
      id: b.id,
      start: first === date ? timeIn(b.start, timeZone) : '00:00',
      end: todayIn(timeZone, new Date(b.end)) === date ? timeIn(b.end, timeZone) : '24:00',
      staffId: b.staffId,
      staff: b.staffId ? (names.get(b.staffId) ?? null) : null,
      reason: b.reason,
      seriesId: b.seriesId,
    }));
}

/**
 * Whose time may this person block? Owners and managers: anyone or the whole salon (null);
 * reception: active specialists; other specialists with "blocks own time": only themselves.
 */
export function blockTargets(
  me: PermissionCatalog['me'],
  staff: StaffList,
  mineId: string | null,
): { staffId: string | null; name: string | null }[] {
  if (me.role !== 'staff' || me.permissions.frontDesk) {
    const active = staff
      .filter((s) => s.active)
      .map((s) => ({ staffId: s.id, name: s.displayName }));
    return me.role === 'staff' ? active : [{ staffId: null, name: null }, ...active];
  }
  if (!me.permissions.blockOwnTime || !mineId) return [];
  const own = staff.find((s) => s.id === mineId);
  return own ? [{ staffId: own.id, name: own.displayName }] : [];
}

/** May this person remove the block? The same rule as creating it. */
export function canRemoveBlock(
  block: Pick<DayBlock, 'staffId'>,
  targets: { staffId: string | null }[],
): boolean {
  return targets.some((t) => t.staffId === block.staffId);
}

/** "HH:MM" ± minutes, kept within the day (00:00–24:00). */
export function shiftTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const total = Math.min(24 * 60, Math.max(0, h * 60 + m + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** The next full hour after now in the salon, as "HH:00" (at most 23:00): where a new block starts. */
export function nextFullHour(timeZone: string, now = new Date(serverNow())): string {
  const [hour, minute] = timeIn(now.toISOString(), timeZone).split(':').map(Number) as [
    number,
    number,
  ];
  const next = new Date(now.getTime() + (60 - minute) * 60_000);
  const [nextHour, nextMinute] = timeIn(next.toISOString(), timeZone).split(':').map(Number) as [
    number,
    number,
  ];
  // Skip a missing hour. After a rollback, keep the next distinct hour the form can select.
  const fullHour = Math.max(hour + 1, nextHour + (nextMinute > 0 ? 1 : 0));
  return `${String(Math.min(23, fullHour)).padStart(2, '0')}:00`;
}

/**
 * The moment of a salon-local date and time ("24:00" = the next midnight) as an ISO string
 * with the right offset for that day, e.g. "2026-11-04T14:00:00+01:00".
 */
export function localToIso(date: string, time: string, timeZone: string): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  // Start with the earlier offset: this picks the first occurrence of a repeated time.
  const before = offsetMs(wanted - 86_400_000, timeZone);
  let utc = wanted - before;
  const actual = offsetMs(utc, timeZone);
  if (actual !== before) {
    const candidate = wanted - actual;
    // If neither offset maps back to the requested time, keep the forward shift across the gap.
    if (offsetMs(candidate, timeZone) === actual) utc = candidate;
  }
  const offset = offsetMs(utc, timeZone) / 60_000;
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  const local = new Date(utc + offset * 60_000).toISOString().slice(0, 19);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** A spring clock change can move the chosen start up to or beyond the end. */
export function blockRange(date: string, from: string, to: string, timeZone: string) {
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(from) || (to !== '24:00' && !clock.test(to)) || from >= to) return null;
  if (!isScheduleDate(date) || !timeZone || !salonFormatter(timeZone, {})) return null;
  const start = localToIso(date, from, timeZone);
  const end = localToIso(date, to, timeZone);
  return Date.parse(start) < Date.parse(end) ? { start, end } : null;
}

const offsetFormat = forLastTimeZone(
  (timeZone) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
);

/** How far the salon's clock is ahead of UTC at that moment. */
function offsetMs(utc: number, timeZone: string): number {
  const parts = offsetFormat(timeZone).formatToParts(new Date(utc));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(utc / 1000) * 1000;
}

/** Task 342: how many weeks a weekly block may repeat (the server's limits) and the start value. */
export const SERIES_WEEKS = { min: 2, max: 26, start: 8 } as const;

/**
 * Task 342: what to say after a weekly block was saved — "8 blocked", or which days stayed free
 * because visits were already there ("12.11, 19.11").
 */
export function seriesDoneText(
  made: { items: unknown[]; skippedDates: string[] },
  t: Dictionary,
): string {
  if (made.skippedDates.length === 0) {
    const count = made.items.length;
    return fill(count === 1 ? t.blocks.seriesAddedOne : t.blocks.seriesAdded, {
      count: String(count),
    });
  }
  const dates = made.skippedDates.map(dayAndMonth).join(', ');
  return fill(t.blocks.seriesSkipped, { count: String(made.items.length), dates });
}

type BlockInput = Pick<TimeBlock, 'staffId' | 'start' | 'end' | 'reason'>;

export function sameBlock(block: TimeBlock, input: BlockInput) {
  return (
    !block.deleted &&
    block.staffId === input.staffId &&
    Date.parse(block.start) === Date.parse(input.start) &&
    Date.parse(block.end) === Date.parse(input.end) &&
    (block.reason ?? '').trim() === (input.reason ?? '').trim()
  );
}

export function newBlockExists(
  rows: TimeBlockList,
  before: Set<string>,
  input: BlockInput,
  weeks: number,
  zone: string,
) {
  const weekly = weeks > 1;
  const shift = (iso: string, days: number) =>
    localToIso(addDays(todayIn(zone, new Date(iso)), days), timeIn(iso, zone), zone);
  for (let week = 0; week < weeks; week++) {
    const expected = week
      ? { ...input, start: shift(input.start, 7 * week), end: shift(input.end, 7 * week) }
      : input;
    if (
      rows.some(
        (row) =>
          !before.has(row.id) && Boolean(row.seriesId) === weekly && sameBlock(row, expected),
      )
    )
      return true;
  }
  return false;
}

// The API accepts 42 days per read. A series can skip any week, including its first.
export async function readBlockWeeks(
  api: BusinessApi,
  org: string,
  location: string,
  date: string,
  weeks: number,
) {
  if (weeks === 1) return api.timeBlocks(org, location, date);
  const pages: Promise<TimeBlockList>[] = [];
  const path =
    '/v1/organizations/' +
    encodeURIComponent(org) +
    '/locations/' +
    encodeURIComponent(location) +
    '/time-blocks';
  for (let week = 0; week < weeks; week += 6) {
    const from = addDays(date, week * 7);
    const to = addDays(date, Math.min(week + 5, weeks - 1) * 7);
    pages.push(api['authed']<TimeBlockList>('GET', path + '?from=' + from + '&to=' + to));
  }
  return (await Promise.all(pages)).flat();
}
