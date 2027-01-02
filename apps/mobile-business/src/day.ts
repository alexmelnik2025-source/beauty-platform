import { serverNow } from './serverClock';
import type { AppointmentDetail, Calendar, Locale, StaffList, TimeOff, WorkingHours } from './api';
import { clockText, intlLocale, weekOrder } from './american';
import { moneyLocale } from './money';

export { INTL_LOCALE } from './american';

/** Dates of the day calendar: always the salon's local date, YYYY-MM-DD. */

export const DEFAULT_TIME_ZONE = 'Europe/Warsaw';

/** A stale salon time zone can be unknown to the device's Intl database. */
export function salonFormatter(
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  locale = 'en-GB',
) {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: timeZone || DEFAULT_TIME_ZONE });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

// Keep only the last zone for each calendar format. Offsets still depend on the instant.
export function forLastTimeZone<T>(create: (zone: string) => T) {
  let last: { zone: string; value: T } | undefined;
  return (zone: string) => {
    if (!last || last.zone !== zone) last = { zone, value: create(zone) };
    return last.value;
  };
}

const dayFormat = forLastTimeZone((timeZone) => {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  return (
    salonFormatter(timeZone, options) ??
    new Intl.DateTimeFormat('en-GB', { ...options, timeZone: DEFAULT_TIME_ZONE })
  );
});

const clockFormat = forLastTimeZone((timeZone) =>
  salonFormatter(timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
);

/** Today in the salon's time zone (not the phone's). */
export function todayIn(timeZone = DEFAULT_TIME_ZONE, now = new Date(serverNow())): string {
  const format = dayFormat(timeZone);
  const parts = format.formatToParts(now);
  const field = (type: 'year' | 'month' | 'day') => parts.find((part) => part.type === type)!.value;
  return `${field('year')}-${field('month')}-${field('day')}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** A real YYYY-MM-DD in the year range accepted by the scheduling API. */
export function isScheduleDate(date: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= '1000-01-01' &&
    date <= '9000-12-31' &&
    addDays(date, 0) === date
  );
}

export type DayLocale = Locale;

/** "wtorek, 3 listopada" — the heading of the day. */
export function dayTitle(date: string, locale: DayLocale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/** "Sobota, 2 stycznia" — the day as a heading. */
export function dayHeading(date: string, locale: DayLocale): string {
  const text = dayTitle(date, locale);
  return text.charAt(0).toLocaleUpperCase(intlLocale(locale)) + text.slice(1);
}

/** "Wt., 15 grudnia" — a chosen day on one line. */
export function dayLabel(date: string, locale: DayLocale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const text = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
  return text.charAt(0).toLocaleUpperCase(intlLocale(locale)) + text.slice(1);
}

/** "20 декабря", with the year when it is not this one. */
export function shortDay(
  iso: string,
  timeZone: string,
  locale: DayLocale,
  now: Date | number = serverNow(),
): string {
  const at = Date.parse(iso);
  const year = salonFormatter(timeZone, { year: 'numeric' });
  if (!Number.isFinite(at) || !year) return '—';
  const format = salonFormatter(
    timeZone,
    {
      day: 'numeric',
      month: 'long',
      ...(year.format(at) === year.format(now) ? {} : { year: 'numeric' }),
    },
    intlLocale(locale),
  );
  return format?.format(at) ?? '—';
}

/** A numeric date for the narrow calendar toolbar. */
export function calendarDate(date: string, locale: DayLocale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(date));
}

/** HH:MM of a moment in the salon's time zone. */
export function timeIn(iso: string, timeZone: string): string {
  const format = clockFormat(timeZone);
  const at = Date.parse(iso);
  return format && Number.isFinite(at) ? format.format(at) : '—';
}

const offsetReader = forLastTimeZone((timeZone) => {
  const zone = salonFormatter(timeZone, { timeZoneName: 'shortOffset' });
  return (instant: number) =>
    Number.isFinite(instant)
      ? zone?.formatToParts(instant).find((p) => p.type === 'timeZoneName')?.value
      : undefined;
});

/** Keep both ends unambiguous when the clocks change during a visit. */
export function visitTimeRange(
  visit: { start: string; time: string; end: string },
  timeZone: string,
) {
  const offset = offsetReader(timeZone);
  const from = offset(Date.parse(visit.start));
  const to = offset(Date.parse(visit.end));
  const end = timeIn(visit.end, timeZone);
  return from && to && from !== to
    ? { start: `${visit.time} ${from}`, end: `${end} ${to}` }
    : { start: visit.time, end };
}

export type DayVisit = {
  id: string;
  start: string;
  end: string;
  status: Calendar['appointments'][number]['status'];
  service: string;
  staff: string;
  staffId: string | null;
  customer: string | null;
  phone: string | null;
  /** Task 161b: booked by a client the cancellation guard marks; the salon has to accept it. */
  waiting: boolean;
  /** Task 243: the visit is on the client's birthday (only for those who see client contacts). */
  birthday: boolean;
};

/**
 * The visits of one day, in time order. Held slots (a client is still confirming),
 * expired holds and cancelled visits are not shown — the list is what will happen.
 */
export function visitsOfDay(calendar: Calendar, date: string): DayVisit[] {
  const clock = clockFormat(calendar.location.timezone);
  const offset = offsetReader(calendar.location.timezone);
  // The same local start can occur twice even when neither visit spans the rollback.
  const firstOffset = new Map<string, string>();
  const repeated = new Set<string>();
  const visits = (calendar.appointments ?? [])
    .filter((a) => a.date === date && !['held', 'expired', 'cancelled'].includes(a.status))
    .map((a) => {
      const start = Date.parse(a.start);
      const time = a.time || (clock && Number.isFinite(start) ? clock.format(start) : '—');
      const startZone = offset(start);
      if (startZone) {
        const first = firstOffset.get(time);
        if (!first) firstOffset.set(time, startZone);
        else if (first !== startZone) repeated.add(time);
      }
      return { a, time, start: Number.isFinite(start) ? start : Infinity, startZone };
    });
  return visits
    .sort((a, b) => a.start - b.start)
    .map(({ a, time, startZone }) => {
      const end = Date.parse(a.end);
      const endTime = clock && Number.isFinite(end) ? clock.format(end) : '—';
      const endZone = offset(end);
      const showOffset = startZone && endZone && (startZone !== endZone || repeated.has(time));
      return {
        id: a.id,
        start: showOffset ? `${time} ${startZone}` : time,
        end: showOffset ? `${endTime} ${endZone}` : endTime,
        status: a.status,
        service: a.service?.name ?? '—',
        staff: a.staff?.displayName ?? '—',
        staffId: a.staff?.id ?? null,
        customer: a.customer?.name ?? null,
        phone: a.customer?.phone ?? null,
        waiting: a.awaitingApproval === true,
        birthday: a.customer?.birthdayToday === true,
      };
    });
}

/** Who works that day and when, e.g. "Kasia 08:00–21:00". Days off are left out. */
export function staffOfDay(
  calendar: Calendar,
  date: string,
  staffId: string | null = null,
): { name: string; hours: string }[] {
  return (calendar.staff ?? []).flatMap((s) => {
    if (staffId && s.id !== staffId) return [];
    const intervals = s.days?.find((d) => d.date === date)?.intervals ?? [];
    if (intervals.length === 0) return [];
    return [
      {
        name: s.displayName,
        hours: clockText(intervals.map((i) => `${i.start}–${i.end}`).join(', ')),
      },
    ];
  });
}

/**
 * The salon's specialist who is the signed-in person (an owner or manager who also
 * cuts hair), or null. Used for the "only mine" switch.
 */
export function myStaffId(staff: StaffList, userId: string): string | null {
  return staff.find((s) => s.userId === userId)?.id ?? null;
}

export function onlyMine(visits: DayVisit[], staffId: string | null): DayVisit[] {
  return staffId ? visits.filter((v) => v.staffId === staffId) : visits;
}

/**
 * Which buttons the visit card shows — the same rules as the web calendar:
 * "came / did not come" once a confirmed visit has started, "paid" after it took place.
 * The server checks everything again.
 */
export function visitActions(
  visit: Pick<AppointmentDetail, 'status' | 'start' | 'paidAt'>,
  canChange: boolean,
  now = serverNow(),
): { came: boolean; noShow: boolean; pay: boolean; unpay: boolean } {
  const started = Date.parse(visit.start) <= now;
  const live = canChange && visit.status === 'confirmed' && started;
  const done = canChange && visit.status === 'completed';
  return { came: live, noShow: live, pay: done && !visit.paidAt, unpay: done && !!visit.paidAt };
}

/** "45,00 zł" in every language, "€45.00" — prices come in hundredths of the salon's currency (launch task L5). */
export function formatPrice(hundredths: number, currency: string, locale: DayLocale): string {
  return new Intl.NumberFormat(moneyLocale(currency, intlLocale(locale)), {
    style: 'currency',
    currency,
    // Intl rounds HUF and ALL to whole units, but salon prices are always in hundredths.
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(hundredths / 100);
}

/** Lets a large amount wrap before the currency or between thousands, never inside a group. */
export function wrapAmount(amount: string) {
  return amount
    .replace(/(\d)([,\u00a0\u202f])(?=\d{3})/g, '$1$2\u200b')
    .replace(/(\d)\u00a0(?=[^\d\u200b›])/g, '$1 ');
}

/** Intl options for "100 zł" and "100,50 zł": whole amounts are written without the cents. */
export function amountDigits(hundredths: number) {
  return { minimumFractionDigits: hundredths % 100 ? 2 : 0, maximumFractionDigits: 2 };
}

/**
 * A weekday alone in a narrow column: Portuguese "short" names are whole words ("segunda") and
 * Latvian ones nearly ("Ceturtd."), so Latvian takes the two letters of its calendars ("Ce").
 */
export const columnWeekday = (name: string, locale: DayLocale) =>
  locale === 'pt'
    ? name.slice(0, 3)
    : locale === 'lv'
      ? name.slice(0, 2).replace('Pi', name.startsWith('Pie') ? 'Pk' : 'Pr')
      : name;

/** "poniedziałek" … "niedziela" for ISO weekdays 1–7. */
export function weekdayName(
  weekday: number,
  locale: DayLocale,
  style: 'long' | 'short' = 'long',
): string {
  // 2026-11-02 is a Monday.
  const name = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: style,
  }).format(new Date(Date.UTC(2026, 10, 1 + weekday, 12)));
  return style === 'short' ? columnWeekday(name, locale) : name;
}

/** "Styczeń 2027". */
export function monthTitle(date: string, locale: DayLocale): string {
  const month = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    month: 'long',
  }).format(new Date(date));
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${date.slice(0, 4)}`;
}

/** "11 stycznia", "11–15 stycznia", "30 stycznia – 2 lutego" (both days included). */
export function dateRange(from: string, to: string, locale: DayLocale): string {
  const format = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  });
  const last = format.format(new Date(to));
  if (from === to) return last;
  // The month comes first in the USA: "January 11–15" (Spanish keeps its own order).
  if (intlLocale(locale) === 'en-US' && from.slice(0, 7) === to.slice(0, 7))
    return `${format.format(new Date(from))}–${Number(to.slice(-2))}`;
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(-2))}–${last}`
    : `${format.format(new Date(from))} – ${last}`;
}

/** The days of the week with their hours, e.g. "09:00–14:00, 15:00–20:00"; null = day off. */
export function weekRows(
  hours: WorkingHours,
  locale: DayLocale,
): { weekday: number; name: string; hours: string | null }[] {
  return weekOrder().map((weekday) => {
    const intervals = hours.weekly.find((d) => d.weekday === weekday)?.intervals ?? [];
    return {
      weekday,
      name: weekdayName(weekday, locale),
      hours: intervals.length
        ? clockText(intervals.map((i) => `${i.start}–${i.end}`).join(', '))
        : null,
    };
  });
}

function shortDate(date: string, locale: DayLocale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/**
 * Time off in words: whole days "śr., 24 gru – pt., 26 gru" (the end is exclusive
 * midnight, so the last day shown is the day before), hours "śr., 24 gru 10:00–14:00".
 */
export function timeOffText(off: Pick<TimeOff, 'start' | 'end'>, locale: DayLocale): string {
  const [startDate, startTime] = off.start.split('T') as [string, string];
  const [endDate, endTime] = off.end.split('T') as [string, string];
  if (startTime === '00:00' && endTime === '00:00') {
    const last = addDays(endDate, -1);
    return last === startDate
      ? shortDate(startDate, locale)
      : `${shortDate(startDate, locale)} – ${shortDate(last, locale)}`;
  }
  if (startDate === endDate)
    return clockText(`${shortDate(startDate, locale)} ${startTime}–${endTime}`);
  return clockText(
    `${shortDate(startDate, locale)} ${startTime} – ${shortDate(endDate, locale)} ${endTime}`,
  );
}

/** Whole days off from `from` to `to` (both included) as the API wants them. */
export function daysOff(from: string, to: string): { start: string; end: string } | null {
  if (to < from || !isScheduleDate(from) || !isScheduleDate(to)) return null;
  const endDate = addDays(to, 1);
  if (!isScheduleDate(endDate)) return null;
  return { start: `${from}T00:00`, end: `${endDate}T00:00` };
}
