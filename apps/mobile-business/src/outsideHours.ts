import type { Calendar } from './api';
import { localToIso } from './blocks';
import { freeRanges } from './calendarTouch';
import { salonFormatter, timeIn, todayIn } from './day';
import { parseTime } from './newVisit';

/** Resolve overrides and absences for the selected specialist, independently of occupied slots. */
export function outsideHours(
  permitted: boolean,
  calendar: Pick<Calendar, 'staff' | 'timeOff'> | null,
  staffId: string,
  date: string,
  zone: string,
  durationMinutes: number,
) {
  if (!permitted || !calendar || durationMinutes <= 0) return null;
  const day = calendar.staff.find((s) => s.id === staffId)?.days.find((d) => d.date === date);
  if (!day || !zone || !salonFormatter(zone, {})) return null;
  const instant = (time: string) => Date.parse(localToIso(date, time, zone));
  const shifts = freeRanges(
    day.intervals.map((i) => ({ start: instant(i.start), end: instant(i.end) })),
    calendar.timeOff
      .filter((o) => o.staffId === staffId)
      .map((o) => ({ start: Date.parse(o.start), end: Date.parse(o.end) })),
    1,
  );
  const duration = durationMinutes * 60000;
  function shortcut(ms: number) {
    const time = timeIn(new Date(ms).toISOString(), zone);
    return todayIn(zone, new Date(ms)) === date && instant(time) === ms ? parseTime(time) : null;
  }
  // A spring gap can move an earlier shift's end past the next one.
  return {
    before: shifts.length ? shortcut(Math.min(...shifts.map((s) => s.start)) - duration) : null,
    after: shifts.length ? shortcut(Math.max(...shifts.map((s) => s.end))) : null,
    start(input: string) {
      const time = parseTime(input);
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
