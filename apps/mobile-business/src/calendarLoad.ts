import type { Calendar } from './api';
import {
  freeRanges,
  gridItems,
  minutes,
  occupiedUntil,
  overlaps,
  salonStep,
  skippedMinutes,
  validSpan,
  type Span,
} from './calendarTouch';
import { addDays } from './day';
import { monthStart, weekStart, weekSummary, type WeekDay } from './week';

export type LoadDay = WeekDay & {
  percent: number | null;
  /** At least one shift was discarded, so the schedule is incomplete. */
  invalidSchedule?: boolean;
  hours: { working: number; busy: number }[];
  free: Span[];
};

export function monthWeeks(first: string) {
  const starts: string[] = [];
  const end = monthStart(first, 1);
  for (let date = weekStart(first); date < end; date = addDays(date, 7)) starts.push(date);
  return starts;
}

function duration(spans: Span[]) {
  return spans.reduce((sum, { start, end }) => sum + end - start, 0);
}

function dailyShifts(person: Calendar['staff'][number], date: string) {
  const intervals = person.days.find((day) => day.date === date)?.intervals ?? [];
  const shifts = intervals
    .map(({ start, end }) => ({ start: minutes(start), end: minutes(end) }))
    .filter(validSpan);
  return { shifts, invalid: shifts.length !== intervals.length };
}

/** Count each person once per hour. Weight the daily percentage by actual scheduled minutes. */
export function weekLoad(calendar: Calendar, from: string, today: string): LoadDay[] {
  return weekSummary(calendar, from).map((day) => {
    const { date } = day;
    const past = date < today;
    // Also let gridItems clip overnight visits and buffers to this local date.
    const previous = addDays(date, -1);
    const appointments = calendar.appointments.filter(
      (v) =>
        (v.date === date || (v.date < date && occupiedUntil(v).slice(0, 10) >= previous)) &&
        (!past || (v.status !== 'held' && v.status !== 'no_show')),
    );
    const schedule = {
      ...calendar,
      appointments,
      blocks: past ? [] : calendar.blocks,
      timeOff: [],
    };
    const absences = { ...calendar, appointments: [], blocks: [] };
    const skipped = skippedMinutes(date, calendar.location.timezone);
    const hours = Array.from({ length: 24 }, () => ({ working: 0, busy: 0 }));
    let capacity = 0;
    let working = 0;
    const free: Span[] = [];
    let invalidSchedule = false;
    for (const person of calendar.staff) {
      const { shifts, invalid } = dailyShifts(person, date);
      if (invalid) invalidSchedule = true;
      const away: Span[] = gridItems(absences, date, person.id, '', '');
      if (skipped) away.push(skipped);
      const available = freeRanges(shifts, away, 1);
      const items = gridItems(schedule, date, person.id, '', '').filter(
        (i) => !past || i.kind === 'visit',
      );
      // A schedule can have changed since a historical visit took place.
      if (past) {
        // A past visit can extend a shift, but the spring gap never existed.
        for (const visit of items) {
          const excluded = skipped ? [...available, skipped] : available;
          available.push(...freeRanges([visit], excluded, 1));
        }
      }
      if (!available.length) continue;
      working++;
      capacity += duration(available);
      free.push(...freeRanges(available, items, 1));
      hours.forEach((hour, h) => {
        const slot = { start: h * 60, end: (h + 1) * 60 };
        const open = available.filter((s) => overlaps(s, slot));
        if (!open.length) return;
        hour.working++;
        if (items.some((i) => overlaps(i, slot) && open.some((s) => overlaps(i, s)))) hour.busy++;
      });
    }
    const busy = capacity - duration(free);
    // Reserve the end colours for completely empty and completely full days.
    const percent = !capacity
      ? null
      : busy === capacity
        ? 100
        : busy === 0
          ? 0
          : Math.max(1, Math.min(99, Math.round((100 * busy) / capacity)));
    return { ...day, working, hours, percent, free, invalidSchedule };
  });
}

/** Keep closed breaks between shifts, without inventing hours for a closed week. */
export function loadHours(days: LoadDay[]) {
  const working = Array.from({ length: 24 }, (_, h) => h).filter((h) =>
    days.some((d) => d.hours[h]!.working),
  );
  if (!working.length) return [];
  const first = working[0]!;
  return Array.from({ length: working.at(-1)! - first + 1 }, (_, i) => first + i);
}

/** Prefer long, uninterrupted openings. Never offer an elapsed time or count a gap twice. */
export function bestWindows(days: LoadDay[], today: string, now: number) {
  return days
    .flatMap(({ date, free }) => {
      if (date < today) return [];
      const windows = free
        .map(({ start, end }) => ({
          date,
          start: date === today ? Math.max(start, now) : start,
          end,
        }))
        .filter((w) => w.end > w.start);
      return windows.sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 1);
    })
    .sort((a, b) => b.end - b.start - (a.end - a.start))
    .slice(0, 2);
}

export function gridScale(fontScale: number, step: number | undefined) {
  return fontScale > 1.15 ? Math.max(2, Math.ceil(20 * fontScale) / salonStep(step)) : 1.2;
}

/** Use the same minute height for the day grid and jumps from the overview. */
export function hourOffset(
  calendar: Calendar,
  date: string,
  staffId: string | null,
  hour: number,
  fontScale: number,
) {
  const spans = calendar.staff
    .filter((p) => !staffId || p.id === staffId)
    .flatMap((person) => [
      ...dailyShifts(person, date).shifts,
      ...gridItems(calendar, date, person.id, '', ''),
    ]);
  if (!spans.length) return 0;
  const first = Math.floor(Math.min(...spans.map((s) => s.start)) / 60);
  const end = Math.ceil(Math.max(...spans.map((s) => s.end)) / 60);
  const scale = gridScale(fontScale, calendar.location.slotStepMinutes);
  return Math.max(0, Math.min(end - 1, hour) - first) * 60 * scale;
}
