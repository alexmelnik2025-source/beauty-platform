/**
 * Task 362: "Otwarte · do 20:00" / "Zamknięte · otwarcie o 10:00" on the salon page. Today's
 * hours come from the API (special days, vacations and salon-wide blocks included); the next
 * days — from the weekly table. The same logic lives in apps/mobile-client/src/salon.ts.
 */
import { clockText } from './us';
import { fill } from './i18n/languages';
import {
  addDays,
  clockToMinutes as minutes,
  isLocalTime,
  minutesToClock,
  toLocal,
  zonedToInstant,
} from './time';

interface Interval {
  start: string;
  end: string;
}

export type OpenStatus =
  | { kind: 'open'; until: string }
  | { kind: 'opensToday'; at: string }
  | { kind: 'opensLater'; inDays: number; weekday: number; at: string }
  | { kind: 'closed' };

// A spring gap can swallow a whole interval. Clamp either boundary inside
// the gap to the first real minute, matching the API's wall-clock comparison.
function actualHours(intervals: Interval[], date: string, zone: string) {
  const exists = (minute: number) =>
    isLocalTime(zonedToInstant(date, minute, zone), date, minute, zone);
  function boundary(clock: string) {
    let low = minutes(clock);
    let high = 1440;
    if (low === high || exists(low)) return clock;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (exists(mid)) high = mid;
      else low = mid;
    }
    return minutesToClock(high);
  }
  return intervals
    .map(({ start, end }) => ({ start: boundary(start), end: boundary(end) }))
    .filter((i) => minutes(i.start) < minutes(i.end))
    .sort((a, b) => minutes(a.start) - minutes(b.start));
}

/**
 * @param today today's real hours, or null when they are not known for `date` (then the weekly
 *   hours of its weekday count)
 * @param date the salon's local date now, `weekday` its ISO weekday, `minute` minutes after midnight
 */
export function openStatus(
  today: { date: string; intervals: Interval[] } | null,
  weekly: { weekday: number; intervals: Interval[] }[],
  now: { date: string; weekday: number; minute: number; timeZone: string },
): OpenStatus {
  const weekdayHours = (weekday: number) =>
    weekly.find((d) => d.weekday === weekday)?.intervals ?? [];
  const hours = actualHours(
    today?.date === now.date ? today.intervals : weekdayHours(now.weekday),
    now.date,
    now.timeZone,
  );
  const current = hours.find((i) => minutes(i.start) <= now.minute && now.minute < minutes(i.end));
  if (current) {
    // Hours that continue without a break (one specialist until 14:00, the next from 14:00).
    let until = current.end;
    for (const i of hours) {
      if (minutes(i.start) <= minutes(until) && minutes(i.end) > minutes(until)) until = i.end;
    }
    return { kind: 'open', until };
  }
  const later = hours.find((i) => minutes(i.start) > now.minute);
  if (later) return { kind: 'opensToday', at: later.start };
  for (let inDays = 1; inDays <= 7; inDays++) {
    const weekday = ((now.weekday - 1 + inDays) % 7) + 1;
    const first = actualHours(weekdayHours(weekday), addDays(now.date, inDays), now.timeZone)[0];
    if (first) return { kind: 'opensLater', inDays, weekday, at: first.start };
  }
  return { kind: 'closed' };
}

/** The salon's local date, ISO weekday and minutes after midnight now. */
export function salonNow(timeZone: string, instant = Date.now()) {
  const now = toLocal(instant, timeZone);
  const [y, m, d] = now.date.split('-').map(Number) as [number, number, number];
  const weekday = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
  return { timeZone, date: now.date, weekday, minute: now.minute };
}

/**
 * "Otwarte · do 20:00" and the like, in the reader's language; `localeTag` is the salon's
 * (salonTag): "Open · until 8:00 PM" in the USA.
 */
export function openStatusText(
  s: OpenStatus,
  p: {
    openUntil: string;
    openUntilMidnight: string;
    opensToday: string;
    opensLater: string;
    tomorrow: string;
    closedNow: string;
  },
  dayName: (weekday: number) => string,
  localeTag = '',
): string {
  switch (s.kind) {
    case 'open':
      return s.until === '24:00'
        ? p.openUntilMidnight
        : fill(p.openUntil, { time: clockText(s.until, localeTag) });
    case 'opensToday':
      return fill(p.opensToday, { time: clockText(s.at, localeTag) });
    case 'opensLater':
      return fill(p.opensLater, {
        day: s.inDays === 1 ? p.tomorrow : dayName(s.weekday),
        time: clockText(s.at, localeTag),
      });
    case 'closed':
      return p.closedNow;
  }
}
