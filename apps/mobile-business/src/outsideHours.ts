import type { Calendar } from './api';
import { localToIso } from './blocks';
import { freeRanges } from './calendarTouch';
import { isScheduleDate, salonFormatter, timeIn, todayIn } from './day';
import { parseTime, readTime } from './newVisit';

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** An explicit empty list is a day off. Missing shift boundaries are not. */
export function validShiftIntervals(intervals: { start: string; end: string }[]) {
  return (
    Array.isArray(intervals) &&
    intervals.every(
      (i) => clock.test(i?.start) && (i.end === '24:00' || clock.test(i.end)) && i.start < i.end,
    )
  );
}

/** Resolve overrides and absences for the selected specialist, independently of occupied slots. */
export function outsideHours(
  permitted: boolean,
  calendar: Pick<Calendar, 'staff' | 'timeOff'> | null,
  staffId: string,
  date: string,
  zone: string,
  durationMinutes: number,
) {
  if (
    !permitted ||
    !Number.isSafeInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    !isScheduleDate(date) ||
    !Array.isArray(calendar?.staff) ||
    !Array.isArray(calendar.timeOff)
  )
    return null;
  const days = calendar.staff.find((s) => s?.id === staffId)?.days;
  const day = Array.isArray(days) && days.find((d) => d?.date === date);
  if (!day || !validShiftIntervals(day.intervals) || !zone || !salonFormatter(zone, {}))
    return null;
  const absences = [];
  for (const off of calendar.timeOff) {
    if (!off?.staffId) return null;
    if (off.staffId !== staffId) continue;
    const start = Date.parse(off.start),
      end = Date.parse(off.end);
    if (!(start < end)) return null;
    absences.push({ start, end });
  }
  const instant = (time: string) => Date.parse(localToIso(date, time, zone));
  const shifts = freeRanges(
    day.intervals.map((i) => ({ start: instant(i.start), end: instant(i.end) })),
    absences,
    1,
  );
  const duration = durationMinutes * 60000;
  function shortcut(ms: number) {
    if (!Number.isFinite(new Date(ms).getTime())) return null;
    const time = timeIn(new Date(ms).toISOString(), zone);
    return todayIn(zone, new Date(ms)) === date && instant(time) === ms ? parseTime(time) : null;
  }
  // A spring gap can move an earlier shift's end past the next one.
  return {
    before: shifts.length ? shortcut(Math.min(...shifts.map((s) => s.start)) - duration) : null,
    after: shifts.length ? shortcut(Math.max(...shifts.map((s) => s.end))) : null,
    start(input: string) {
      const time = readTime(input);
      if (!time) return null;
      const start = instant(time);
      const iso = new Date(start).toISOString();
      if (
        todayIn(zone, new Date(start)) !== date ||
        timeIn(iso, zone) !== time ||
        shifts.some((s) => start >= s.start && start + duration <= s.end)
      )
        return null;
      return iso;
    },
  };
}
