'use client';
import { PortfolioEditor } from '@/components/ProfileImages';
import { ProfileSteps } from '@/components/ProfileSteps';
import { DRINK_ICON, MOOD_ICON, visitDrinkLabel } from '@/components/wishes/wishes';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { api, ApiError, apiResponse, newIdempotencyKey } from '@/lib/api';
import { calendarErrorText, errorText, fill, useI18n } from '@/lib/i18n';
import {
  addDays,
  clockToMinutes,
  formatDay,
  shortDate,
  shortRange,
  minutesToClock,
  toLocal,
  todayIn,
  weekdayShort,
  zonedToInstant,
} from '@/lib/time';
import type {
  Appointment,
  AppointmentDetail,
  Calendar as CalendarData,
  Service,
  Staff,
  TimeBlock,
} from '@/lib/types';
import { useSession, useSalonTag, useClock } from '../Session';
import { ErrorBox, initials, Sheet, Spinner } from '../ui';
import { AppointmentSheet } from './AppointmentSheet';
import { ReservationSheet } from './BlockSheet';
import { FreeTime, type FreeAction } from './FreeTime';
import { ResizableItem } from './ResizableItem';
import { ClientsNow } from './ClientsNow';
import { MoveSheet, type MoveTarget } from './MoveSheet';
import { NewItemSheet, type NewItemDraft } from './NewItemSheet';
import { TillReminder } from './TillReminder';
import { SetupSteps } from './SetupSteps';
import { TillStrip } from './TillStrip';
import { isTwelveHour, weekStart } from '@/lib/us';

const REFRESH_MS = 30_000;
const HOUR_PX = 80;
/** How far (px) the mouse must travel before a press on a visit becomes a drag (task 221). */
const DRAG_START_PX = 6;

/** A visit being dragged: where it was grabbed and where it would land now. */
interface Drag {
  appointment: Appointment;
  /** Minutes between the visit's start and the point it was grabbed at. */
  grabMinutes: number;
  x: number;
  y: number;
  moved: boolean;
  staffId: string;
  /** The day of the column it would land in (another day in the week view, task 222). */
  date: string;
  minute: number;
}

/** Minutes of an ISO instant within the column's day (clipped to the day). */
function dayMinute(iso: string, day: string, tz: string) {
  const local = toLocal(iso, tz);
  if (local.date < day) return 0;
  if (local.date > day) return 24 * 60;
  return local.minute;
}

// Keep the shared week rail on salon clock time. Elapsed minutes belong only
// to the API, since a clock interval may include a skipped or repeated hour.
const DAY = 24 * 60;
const MINUTE = 60_000;

function visitSegment(a: Appointment, day: string, tz: string) {
  const start = dayMinute(a.start, day, tz);
  const end = dayMinute(a.end, day, tz);
  if (start === DAY || (end === 0 && a.date < day)) return null;
  // A visit entirely within the repeated hour can end earlier on the clock.
  return { start, end: end > start ? end : Math.min(DAY, start + a.durationMinutes) };
}

// Prefer the original UTC offset when a clock time occurs twice.
function gridInstant(iso: string, date: string, minute: number, tz: string) {
  const local = toLocal(iso, tz);
  if (local.date === date) {
    const shifted = Date.parse(iso) + (minute - local.minute) * MINUTE;
    const candidate = toLocal(shifted, tz);
    if (candidate.date === date && candidate.minute === minute) return shifted;
  }
  return zonedToInstant(date, minute, tz);
}

type CachedRange = { etag: string | null; data: CalendarData };
export function Calendar() {
  const { t } = useI18n();
  const tag = useSalonTag();
  const clock = useClock();
  const session = useSession();
  const { orgId, location } = session;
  const tz = location.timezone;
  const base = `/v1/organizations/${orgId}/locations/${location.id}`;

  // ?date=YYYY-MM-DD opens a given day (links from notifications and emails).
  const [date, setDate] = useState(() => {
    const wanted =
      typeof window === 'undefined'
        ? null
        : new URLSearchParams(window.location.search).get('date');
    return wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? wanted : todayIn(tz);
  });
  const [latestData, setData] = useState<CalendarData | null>(null);
  // Keep the captured button mounted even when a poll moves it to another column.
  const [dragData, setDragData] = useState<CalendarData | null>(null);
  const data = dragData ?? latestData;
  const [error, setError] = useState('');
  const [services, setServices] = useState<Service[]>([]);
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [showCancelled, setShowCancelled] = useState(false);
  // Task 222: "Tydzień" — one specialist's week, a column per day.
  const [mode, setMode] = useState<'day' | 'week'>('day');
  const [weekStaffId, setWeekStaffId] = useState<string | null>(null);
  const [blockMenu, setBlockMenu] = useState<Appointment | null>(null);
  const [initialCheckout, setInitialCheckout] = useState(false);
  // ?visit=<id> also opens that visit's card (automation alerts: «Niezamknięte wizyty», a booking
  // waiting for approval).
  const [openAppointment, setOpenAppointment] = useState<string | null>(() => {
    const wanted =
      typeof window === 'undefined'
        ? null
        : new URLSearchParams(window.location.search).get('visit');
    return wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null;
  });
  const [openBlock, setOpenBlock] = useState<TimeBlock | null>(null);
  // A block stretched over visits opens with its new end and the question "block anyway?".
  const [conflict, setConflict] = useState<{ count?: number } | null>(null);
  const [draft, setDraft] = useState<NewItemDraft | null>(null);
  const [absence, setAbsence] = useState<Omit<NewItemDraft, 'kind'> | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  /**
   * Owner 01.12.2026: a visit let go somewhere else stays there at once — no extra window. While
   * it saves it is drawn where it was dropped; then a short line says where it went, with
   * «Cofnij».
   */
  const [dropped, setDropped] = useState<Drag | null>(null);
  const [moved, setMoved] = useState<{ text: string; undo?: MoveTarget } | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** The click that ends a drag must not also open the visit card. */
  const justDragged = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  // Task 221: owners and managers move any visit; a specialist only their own, in their own
  // column, and only with "change own visits". The server checks the same again.
  const manager = session.role !== 'staff';
  const canDrag = manager || session.permissions.changeOwnAppointments === true;
  const canOutside = manager || session.permissions.bookOutsideHours === true;
  /** Task 228: "Kasa dnia" for those who see the salon's (or their own) earnings. */
  const canSeeTill = manager || session.permissions.viewOwnEarnings === true;
  const [now, setNow] = useState(() => Date.now());
  const today = todayIn(tz);
  // The first day of the shown week: Monday; Sunday for a salon in the USA.
  const monday = weekStart(date, tz);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday]);
  const ranges = useRef<{ visible: CachedRange; previous: CachedRange } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);

  const latestRequest = useRef(0);
  const retries = useRef(new Map<string, { payload: string; key: string }>());
  async function reschedule(id: string, body: object) {
    const path = `${base}/appointments/${id}/reschedule`;
    const payload = JSON.stringify(body);
    const previous = retries.current.get(path);
    const attempt =
      previous?.payload === payload ? previous : { payload, key: newIdempotencyKey() };
    retries.current.set(path, attempt);
    try {
      const result = await api<AppointmentDetail>(path, {
        method: 'POST',
        idempotencyKey: attempt.key,
        body,
      });
      if (retries.current.get(path) === attempt) retries.current.delete(path);
      return result;
    } catch (err) {
      // Only a definitive rejection rules out a lost success response.
      if (
        err instanceof ApiError &&
        err.status >= 400 &&
        err.status < 500 &&
        retries.current.get(path) === attempt
      ) {
        retries.current.delete(path);
      }
      throw err;
    }
  }

  const load = useCallback(
    async (fresh = false) => {
      const request = ++latestRequest.current;
      const from = mode === 'week' ? monday : date;
      const previousDay = addDays(from, -1);
      const cache = fresh ? null : ranges.current;
      async function read(query: { from: string; to: string }, cached?: CachedRange) {
        const res = await apiResponse(`${base}/calendar`, {
          query,
          headers: cached?.etag ? { 'If-None-Match': cached.etag } : {},
        });
        if (res.status === 304 && cached) return cached;
        return { etag: res.headers.get('ETag'), data: (await res.json()) as CalendarData };
      }
      try {
        // The API selects by start date. Include only visits still in progress at midnight.
        const [visible, previous] = await Promise.all([
          read({ from, to: mode === 'week' ? addDays(monday, 6) : date }, cache?.visible),
          read({ to: previousDay, from: previousDay }, cache?.previous),
        ]);
        if (request !== latestRequest.current) return;
        if (visible === cache?.visible && previous === cache.previous) return;
        ranges.current = { visible, previous };
        const next = visible.data;
        const midnight = zonedToInstant(from, 0, tz);
        const overnight = next.reminder?.locked
          ? []
          : previous.data.appointments.filter(
              (a) =>
                a.date === previousDay &&
                Date.parse(a.end) > midnight &&
                !next.appointments.some((v) => v.id === a.id),
            );
        setData(
          overnight.length ? { ...next, appointments: [...overnight, ...next.appointments] } : next,
        );
        setError('');
      } catch (err) {
        if (request === latestRequest.current) setError(errorText(t, err));
      }
    },
    [base, date, mode, monday, t, tz],
  );

  // A mutation can finish after navigation. Refresh the currently visible range.
  const currentLoad = useRef(load);
  useEffect(() => {
    currentLoad.current = load;
    ranges.current = null;
    dragRef.current = null;
    setDrag(null);
    setDragData(null);
    setError('');
    setData(null);
    void load(true);
  }, [load]);

  // Refresh every 30 s while the tab is visible, and right away when it becomes visible.
  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load]);

  // A busy server must not leave "Nowa wizyta" without services until the page is reloaded.
  const [listsAsked, setListsAsked] = useState(0);
  useEffect(() => {
    let timer = 0;
    Promise.all([
      api<Service[]>(`${base}/services`).then(setServices),
      api<Staff[]>(`${base}/staff`).then(setStaffList),
    ]).catch(() => {
      timer = window.setTimeout(() => setListsAsked((n) => n + 1), REFRESH_MS);
    });
    return () => window.clearTimeout(timer);
  }, [base, listsAsked]);

  const colors = useMemo(
    () => new Map(services.map((s) => [s.id, s.color ?? '#000000'])),
    [services],
  );

  // The specialist whose week is shown: the chosen one, else the first in the calendar.
  const weekStaff =
    data?.staff.find((s) => s.id === weekStaffId) ?? (mode === 'week' ? data?.staff[0] : undefined);

  const view = useMemo(() => {
    if (!data) return null;
    // Day: a column per specialist. Week (task 222): a column per day of one specialist.
    const columns =
      mode === 'week' && weekStaff
        ? week.map((d) => ({ key: d, staff: weekStaff, date: d }))
        : data.staff.map((s) => ({ key: s.id, staff: s, date }));

    const appointments = data.appointments.filter(
      (a) =>
        (mode === 'day' || a.staff.id === weekStaff?.id) &&
        (showCancelled || a.status !== 'cancelled'),
    );
    const blocks = data.blocks.filter((b) => !b.deleted);
    // Visible hours: everyone's working time plus anything booked outside it.
    let first = Infinity;
    let last = -Infinity;
    for (const c of columns) {
      for (const i of c.staff.days.find((d) => d.date === c.date)?.intervals ?? []) {
        first = Math.min(first, clockToMinutes(i.start));
        last = Math.max(last, clockToMinutes(i.end));
      }
    }
    for (const c of columns) {
      for (const b of blocks) {
        if (b.staffId && b.staffId !== c.staff.id) continue;
        const start = dayMinute(b.start, c.date, tz),
          end = dayMinute(b.end, c.date, tz);
        // A day off lasts until midnight and must not stretch the calendar to the whole day.
        if (end > start && start > 0 && end < 24 * 60) {
          first = Math.min(first, start);
          last = Math.max(last, end);
        }
      }
    }
    const segments = columns.flatMap((c) =>
      appointments.flatMap((a) => {
        if (a.staff.id !== c.staff.id) return [];
        const segment = visitSegment(a, c.date, tz);
        if (!segment) return [];
        first = Math.min(first, segment.start);
        last = Math.max(last, segment.end);
        return [{ ...segment, appointment: a, key: c.key }];
      }),
    );
    if (!Number.isFinite(first)) {
      first = 9 * 60;
      last = 18 * 60;
    }
    // Phone check 08.12 (W2): the grid starts at the first hour with work or a visit — no empty
    // grey hour above it; one spare hour stays at the end.
    const startMin = Math.max(0, Math.floor(first / 60) * 60);
    const endMin = Math.min(24 * 60, Math.ceil(last / 60) * 60 + 60);
    return { columns, segments, blocks, startMin, endMin };
  }, [data, date, showCancelled, mode, week, weekStaff, tz]);

  const px = (minutes: number) => ((minutes - (view?.startMin ?? 0)) / 60) * HOUR_PX;

  // Once per day shown: scroll to the current time (today) or to the first visit.
  useEffect(() => {
    const key = `${location.id}:${mode}:${mode === 'week' ? monday : date}`;
    if (!view || !scroller.current || scrolledFor.current === key) return;
    scrolledFor.current = key;
    const nowLocal = toLocal(Date.now(), tz);
    const first = view.segments.map((s) => s.start).sort((x, y) => x - y)[0];
    const showsToday = view.columns.some((c) => c.date === nowLocal.date);
    const target = showsToday ? nowLocal.minute : (first ?? view.startMin + 60);
    scroller.current.scrollTop = Math.max(0, ((target - view.startMin) / 60) * HOUR_PX - HOUR_PX);
  }, [view, date, monday, mode, location.id, tz]);

  const step = data?.location.slotStepMinutes || 15;
  const isOwn = (id: string | null) =>
    staffList.some((s) => s.id === id && s.userId === session.me.user.id);
  const mayBlock = (id: string | null) =>
    manager ||
    (id !== null &&
      (session.permissions.frontDesk || (isOwn(id) && session.permissions.blockOwnTime)));
  const mayVisit = (id: string, permission: 'changeOwnAppointments' | 'createOwnAppointments') =>
    manager ||
    (isOwn(id) ? session.permissions[permission] : session.permissions.manageAllAppointments);
  const preferred = weekStaff ?? data?.staff[0];
  const blockStaff =
    preferred && mayBlock(preferred.id) ? preferred : data?.staff.find((s) => mayBlock(s.id));
  const ownProfile = staffList.find((s) => s.userId === session.me.user.id);
  const visitStaff =
    preferred && mayVisit(preferred.id, 'createOwnAppointments')
      ? preferred
      : data?.staff.find((s) => mayVisit(s.id, 'createOwnAppointments'));
  function saved(day: string, reserved = false) {
    setDraft(null);
    setOpenBlock(null);
    setAbsence(null);
    if (reserved) setMoved({ text: t.reservation.saved });
    if (day !== date) setDate(day);
    else void load(true);
  }

  // Task 221: drag a visit with the mouse to another time or specialist. Touch screens keep
  // scrolling the calendar; there the visit card's "Przenieś" does the same.
  function startDrag(e: ReactPointerEvent<HTMLButtonElement>, a: Appointment, day: string) {
    if (
      !mayVisit(a.staff.id, 'changeOwnAppointments') ||
      a.status !== 'confirmed' ||
      e.pointerType === 'touch' ||
      e.button !== 0
    ) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragData(data);
    dragRef.current = {
      appointment: a,
      grabMinutes:
        ((e.clientY - rect.top) / HOUR_PX) * 60 +
        (day === a.date ? 0 : DAY - clockToMinutes(a.time)),
      x: e.clientX,
      y: e.clientY,
      moved: false,
      staffId: a.staff.id,
      date: a.date,
      minute: clockToMinutes(a.time),
    };
  }

  function moveDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d || !view || !grid.current || !data) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_START_PX) return;
    const cols = Array.from(grid.current.querySelectorAll<HTMLElement>('[data-staff-col]'));
    if (cols.length === 0) return;
    let col =
      cols.find((c) => c.dataset.staffCol === d.staffId && c.dataset.colDate === d.date) ??
      cols[0]!;
    // Another specialist (owner, manager, reception) or, in one specialist's week, another day.
    if (manager || session.permissions.manageAllAppointments === true || mode === 'week') {
      col =
        cols.find((c) => {
          const r = c.getBoundingClientRect();
          return e.clientX >= r.left && e.clientX < r.right;
        }) ?? col;
    }
    const top = col.getBoundingClientRect().top;
    const step = data.location.slotStepMinutes || 15;
    const raw = view.startMin + ((e.clientY - top) / HOUR_PX) * 60 - d.grabMinutes;
    const snapped = Math.round(raw / step) * step;
    const day = col.dataset.colDate!;
    const previous = snapped < 0 && d.grabMinutes >= DAY - clockToMinutes(d.appointment.time);
    const minute = previous
      ? Math.max(0, DAY + snapped)
      : Math.min(DAY - step, Math.max(0, snapped));
    const next = {
      ...d,
      moved: true,
      staffId: col.dataset.staffCol ?? d.staffId,
      date: previous ? addDays(day, -1) : day,
      minute,
    };
    dragRef.current = next;
    setDrag(next);
  }

  function endDrag(cancelled: boolean) {
    const d = dragRef.current;
    setDragData(null);
    dragRef.current = null;
    setDrag(null);
    if (!d?.moved) return;
    justDragged.current = true;
    window.setTimeout(() => {
      justDragged.current = false;
    }, 0);
    const a = d.appointment;
    const same =
      d.staffId === a.staff.id && d.date === a.date && d.minute === clockToMinutes(a.time);
    if (cancelled || same) return;
    setDropped(d);
    void moveNow({ appointment: a, date: d.date, staffId: d.staffId, minute: d.minute });
  }

  /**
   * Saves a dropped visit right away with the same «reschedule» as «Przenieś» (the server checks
   * rights, collisions and hours again, and the client gets the usual message). When the server
   * refuses — outside working hours, a taken time — the move window opens with the reason and,
   * for those allowed, «Zapisz także poza godzinami pracy».
   */
  async function moveNow(target: MoveTarget, undo = false) {
    const a = target.appointment;
    setMoved(null);
    try {
      const instant = undo
        ? Date.parse(a.start)
        : gridInstant(a.start, target.date, target.minute, tz);
      const local = toLocal(instant, tz);
      if (local.date !== target.date || local.minute !== target.minute) {
        setMoved({ text: clock(minutesToClock(target.minute)) + ' · ' + t.visitProducts.moveBook });
        return;
      }
      const saved = await reschedule(a.id, {
        version: a.version,
        start: new Date(instant).toISOString(),
        staffId: target.staffId,
        allowOutsideHours: false,
      });
      await currentLoad.current(true);
      const staff = staffList.find((s) => s.id === target.staffId)?.displayName ?? '';
      const time = `${clock(minutesToClock(target.minute))}–${clock(toLocal(instant + a.durationMinutes * MINUTE, tz).time)}`;
      setMoved({
        text: fill(undo ? t.calendar.dropUndone : t.calendar.dropMoved, { time, staff }),
        undo: undo
          ? undefined
          : {
              appointment: { ...a, version: saved.version },
              date: a.date,
              staffId: a.staff.id,
              minute: clockToMinutes(a.time),
            },
      });
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'VERSION_CONFLICT' || err.status === 0 || err.status >= 500)
      ) {
        setMoved({ text: calendarErrorText(t, err) });
        await currentLoad.current(true);
      } else if (undo) setMoved({ text: calendarErrorText(t, err) });
      else setMoveTarget(target);
    } finally {
      setDropped(null);
    }
  }

  // The «Przeniesiono» line goes away by itself after a while.
  useEffect(() => {
    if (!moved) return;
    const timer = window.setTimeout(() => setMoved(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [moved]);

  /** Where the visit is drawn: under the mouse, or where it was let go while it saves. */
  const ghost = drag?.moved ? drag : dropped;
  const ghostEnd = ghost
    ? toLocal(
        gridInstant(ghost.appointment.start, ghost.date, ghost.minute, tz) +
          ghost.appointment.durationMinutes * MINUTE,
        tz,
      )
    : null;

  /** "15:00" on the rail; the shorter "3 PM" in the USA. */
  const railHour = (minute: number) => {
    const time = minutesToClock(minute);
    return isTwelveHour(tag) ? clock(time).replace(':00', '') : time;
  };

  if (error && !data) {
    return (
      <div className="page-head">
        <ErrorBox>{error}</ErrorBox>
      </div>
    );
  }

  return (
    <>
      <div className="cal-toolbar">
        <div className="date-title">
          {/* Task Q6: on a phone the whole header is one row — a short date ("22 lis"; the weekday is
              right below in the week strip) and
              the salon on one line each, never wrapping over several lines. */}
          <strong>
            <span className="hide-mobile">
              {mode === 'week'
                ? `${formatDay(monday, tag)} – ${formatDay(addDays(monday, 6), tag)}`
                : formatDay(date, tag)}
            </span>
            <span className="only-mobile" data-testid="cal-date-short">
              {mode === 'week' ? shortRange(monday, addDays(monday, 6), tag) : shortDate(date, tag)}
            </span>
          </strong>
          <span className="small muted cal-location">{location.name}</span>
        </div>
        <div className="tabs cal-mode" role="group" aria-label={t.calendar.viewLabel}>
          <button type="button" aria-pressed={mode === 'day'} onClick={() => setMode('day')}>
            {t.calendar.dayView}
          </button>
          <button type="button" aria-pressed={mode === 'week'} onClick={() => setMode('week')}>
            {t.calendar.weekView}
          </button>
        </div>
        {mode === 'week' && data && data.staff.length > 1 ? (
          <select
            className="cal-staff-pick"
            aria-label={t.calendar.weekOf}
            value={weekStaff?.id ?? ''}
            onChange={(e) => setWeekStaffId(e.target.value)}
          >
            {data.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          className="icon-btn hide-mobile"
          aria-label={mode === 'week' ? t.calendar.previousWeek : t.calendar.previousDay}
          onClick={() => setDate(addDays(date, mode === 'week' ? -7 : -1))}
        >
          ‹
        </button>
        <button type="button" className="btn btn--quiet btn--small" onClick={() => setDate(today)}>
          {t.common.today}
        </button>
        <button
          type="button"
          className="icon-btn hide-mobile"
          aria-label={mode === 'week' ? t.calendar.nextWeek : t.calendar.nextDay}
          onClick={() => setDate(addDays(date, mode === 'week' ? 7 : 1))}
        >
          ›
        </button>
        {(manager || blockStaff) && (
          <button
            type="button"
            className="btn btn--quiet btn--small hide-mobile"
            onClick={() =>
              setDraft({
                kind: 'block',
                staffId: blockStaff?.id ?? null,
                date,
                minute: 12 * 60,
              })
            }
          >
            {t.calendar.blockTime}
          </button>
        )}
        {(manager || visitStaff) && (
          <button
            type="button"
            className="btn btn--small"
            aria-label={t.calendar.newAppointment}
            onClick={() =>
              setDraft({
                kind: 'appointment',
                staffId: visitStaff?.id ?? null,
                date,
                minute: 12 * 60,
              })
            }
          >
            +<span className="hide-mobile">&nbsp;{t.calendar.newAppointment}</span>
          </button>
        )}
      </div>

      <div className="week-strip" role="group" aria-label={formatDay(monday, tag)}>
        <button
          type="button"
          className="week-arrow"
          aria-label={t.calendar.previousWeek}
          onClick={() => setDate(addDays(date, -7))}
        >
          ‹
        </button>
        {week.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={mode === 'day' && d === date}
            className={d === today ? 'is-today' : undefined}
            onClick={() => {
              setDate(d);
              setMode('day');
            }}
          >
            <span>{weekdayShort(d, tag)}</span>
            <b>{Number(d.slice(8))}</b>
          </button>
        ))}
        <button
          type="button"
          className="week-arrow"
          aria-label={t.calendar.nextWeek}
          onClick={() => setDate(addDays(date, 7))}
        >
          ›
        </button>
      </div>

      {manager && <ProfileSteps key={base} base={base} home />}
      {!manager && ownProfile && (
        <details>
          <summary>{t.salonProfile.portfolio}</summary>
          <PortfolioEditor
            key={ownProfile.id}
            base={base}
            staffId={ownProfile.id}
            services={services.filter((s) => ownProfile.serviceIds.includes(s.id))}
          />
        </details>
      )}
      {manager && data ? (
        <SetupSteps
          key={`setup-${session.me.user.id}-${base}`}
          base={base}
          userId={session.me.user.id}
        />
      ) : null}

      {/* Task 368: the salon as clients see it now — today's day view only. */}
      {manager && mode === 'day' && date === today ? (
        <ClientsNow base={base} refresh={data} />
      ) : null}

      {manager && mode === 'day' && date === today ? (
        <TillReminder base={base} today={today} refresh={data} onOpen={setDate} />
      ) : null}

      {canSeeTill && mode === 'day' && date <= today ? (
        <TillStrip base={base} date={date} currency={location.currency} refresh={data} />
      ) : null}

      {error ? (
        <div style={{ padding: '8px 24px' }}>
          <ErrorBox>{error}</ErrorBox>
        </div>
      ) : null}

      {!data || !view ? (
        <Spinner />
      ) : data.staff.length === 0 ? (
        <div className="cal-empty muted">{t.calendar.noStaff}</div>
      ) : (
        <div className="cal-scroll" ref={scroller}>
          <div
            className={mode === 'week' ? 'cal-grid cal-grid--week' : 'cal-grid'}
            ref={grid}
            data-testid={mode === 'week' ? 'calendar-week' : 'calendar-day'}
            style={{ '--cols': view.columns.length } as CSSProperties}
          >
            <div className="cal-head">
              <div className="corner" />
              {view.columns.map(({ key, staff: s, date: day }) => {
                const hours = s.days.find((d) => d.date === day)?.intervals ?? [];
                return (
                  <div
                    key={key}
                    className={`staff-head${mode === 'week' && day === today ? ' is-today' : ''}`}
                  >
                    {mode === 'week' ? (
                      <button
                        type="button"
                        className="avatar day-pick"
                        aria-label={formatDay(day, tag)}
                        onClick={() => {
                          setMode('day');
                          setDate(day);
                        }}
                      >
                        {Number(day.slice(8))}
                      </button>
                    ) : (
                      <span className="avatar" aria-hidden="true">
                        {initials(s.displayName)}
                      </span>
                    )}
                    <span>
                      {mode === 'week' ? weekdayShort(day, tag) : s.displayName}
                      <small>
                        {hours.length
                          ? hours.map((h) => `${clock(h.start)}–${clock(h.end)}`).join(', ')
                          : t.calendar.dayOff}
                      </small>
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="rail" aria-hidden="true">
              {Array.from({ length: (view.endMin - view.startMin) / 60 }, (_, i) => (
                <div key={i}>{railHour(view.startMin + i * 60)}</div>
              ))}
            </div>

            {view.columns.map(({ key, staff: s, date: day }) => {
              const unavailable = [
                ...data.timeOff.filter((o) => o.staffId === s.id),
                ...(data.linkedBusy ?? [])
                  .filter((b) => b.staffId === s.id)
                  .map((b) => ({
                    ...b,
                    id: 'linked-' + b.start + '-' + b.end,
                    note: t.calendar.blocked,
                  })),
              ];
              const hours = s.days.find((d) => d.date === day)?.intervals ?? [];
              const height = ((view.endMin - view.startMin) / 60) * HOUR_PX;
              const actions: FreeAction[] = [];
              if (mayVisit(s.id, 'createOwnAppointments')) actions.push('appointment');
              if (mayBlock(s.id)) actions.push('block');
              if (manager || session.permissions.manageTeam) actions.push('absence');
              const nowLocal = toLocal(now, tz);
              return (
                <div
                  key={key}
                  className="col"
                  style={{ height }}
                  data-staff-col={s.id}
                  data-col-date={day}
                >
                  {hours.map((h) => (
                    <div
                      key={h.start}
                      className="work"
                      style={{
                        top: px(clockToMinutes(h.start)),
                        height: px(clockToMinutes(h.end)) - px(clockToMinutes(h.start)),
                        backgroundPositionY: -px(clockToMinutes(h.start)),
                      }}
                    />
                  ))}
                  <FreeTime
                    key={day + '|' + s.id}
                    start={view.startMin}
                    end={view.endMin}
                    step={step}
                    hourPx={HOUR_PX}
                    label={
                      t.calendar.newAppointment +
                      ' · ' +
                      (mode === 'week' ? formatDay(day, tag) : s.displayName)
                    }
                    busy={[
                      ...data.appointments
                        .filter(
                          (a) =>
                            a.staff.id === s.id &&
                            a.status !== 'cancelled' &&
                            a.status !== 'expired',
                        )
                        .map((a) => ({
                          start: dayMinute(a.start, day, tz),
                          end: dayMinute(a.blockedUntil, day, tz),
                        })),
                      ...[
                        ...view.blocks.filter((b) => !b.staffId || b.staffId === s.id),
                        ...unavailable,
                      ].map((b) => ({
                        start: dayMinute(b.start, day, tz),
                        end: dayMinute(b.end, day, tz),
                      })),
                    ].filter((r) => r.end > r.start)}
                    actions={actions}
                    choose={(action, minute, durationMinutes) => {
                      const selected = { staffId: s.id, date: day, minute, durationMinutes };
                      if (action === 'absence') setAbsence(selected);
                      else setDraft({ ...selected, kind: action });
                    }}
                  />
                  {unavailable.map((o) => {
                    const top = px(Math.max(view.startMin, dayMinute(o.start, day, tz)));
                    const bottom = px(Math.min(view.endMin, dayMinute(o.end, day, tz)));
                    if (bottom <= top) return null;
                    return (
                      <div key={o.id} className="block" style={{ top, height: bottom - top }}>
                        {o.note ?? t.calendar.dayOff}
                      </div>
                    );
                  })}
                  {view.blocks
                    .filter((b) => b.staffId === s.id || b.staffId === null)
                    .map((b) => {
                      const top = px(Math.max(view.startMin, dayMinute(b.start, day, tz)));
                      const bottom = px(Math.min(view.endMin, dayMinute(b.end, day, tz)));
                      if (bottom <= top) return null;
                      return (
                        <ResizableItem
                          key={b.id}
                          top={top}
                          start={Math.max(view.startMin, dayMinute(b.start, day, tz))}
                          end={Math.min(view.endMin, dayMinute(b.end, day, tz))}
                          hourPx={HOUR_PX}
                          step={step}
                          minEnd={Math.max(
                            step,
                            (Math.floor(dayMinute(b.start, day, tz) / step) + 1) * step,
                          )}
                          maxEnd={view.endMin}
                          enabled={
                            !!mayBlock(b.staffId) &&
                            toLocal(Date.parse(b.end) - 1, tz).date === day &&
                            dayMinute(b.end, day, tz) <= view.endMin
                          }
                          name={b.reason || t.calendar.blocked}
                          save={async (minute) => {
                            const end = new Date(zonedToInstant(day, minute, tz)).toISOString();
                            try {
                              await api(`${base}/time-blocks/${b.id}`, {
                                method: 'PATCH',
                                body: { version: b.version, end },
                              });
                            } catch (err) {
                              if (
                                !(err instanceof ApiError) ||
                                err.code !== 'APPOINTMENTS_IN_THE_WAY'
                              )
                                throw err;
                              setConflict({ count: err.affectedCount });
                              setOpenBlock({ ...b, end });
                            }
                          }}
                          refresh={() => currentLoad.current(true)}
                        >
                          {(_, height) => (
                            <button
                              type="button"
                              className="block"
                              style={{ top, height }}
                              onClick={() => {
                                setConflict(null);
                                setOpenBlock(b);
                              }}
                            >
                              {b.reason ?? t.calendar.blocked}
                              {b.staffId === null ? ' · ' + t.calendar.wholeSalon : ''}
                            </button>
                          )}
                        </ResizableItem>
                      );
                    })}
                  {view.segments
                    .filter((segment) => segment.key === key)
                    .map(({ appointment: a, start, end }) => {
                      const actualEnd = toLocal(a.end, tz);
                      const continues = actualEnd.date > day && actualEnd.minute !== 0;
                      const endLabel = (minute: number) =>
                        clock(minute === end ? actualEnd.time : minutesToClock(minute % DAY));
                      return (
                        <ResizableItem
                          key={a.id}
                          start={start}
                          end={end}
                          minEnd={a.date < day ? 0 : (Math.floor(start / step) + 1) * step}
                          maxEnd={view.endMin}
                          startLabel={clock(a.time)}
                          endLabel={endLabel}
                          normalizeEnd={(minute) => {
                            if (minute === DAY) return DAY;
                            // Step over a missing spring hour in the direction of the resize.
                            const resolved = toLocal(zonedToInstant(day, minute, tz), tz).minute;
                            return minute < end ? minute - (resolved - minute) : resolved;
                          }}
                          top={px(start)}
                          hourPx={HOUR_PX}
                          step={step}
                          enabled={
                            !!mayVisit(a.staff.id, 'changeOwnAppointments') &&
                            !continues &&
                            a.status === 'confirmed' &&
                            !ghost
                          }
                          name={a.customer?.name || a.service.name}
                          save={async (minute) => {
                            const instant = gridInstant(a.end, day, minute, tz);
                            await reschedule(a.id, {
                              version: a.version,
                              start: a.start,
                              durationMinutes: (instant - Date.parse(a.start)) / MINUTE,
                            });
                          }}
                          refresh={() => currentLoad.current(true)}
                        >
                          {(preview, height) => (
                            <AppointmentBlock
                              appointment={a}
                              end={endLabel(preview)}
                              top={px(start)}
                              height={Math.max(12, height - 2)}
                              color={colors.get(a.service.id)}
                              dragging={
                                (drag?.moved === true && drag.appointment.id === a.id) ||
                                dropped?.appointment.id === a.id
                              }
                              onMenu={() => setBlockMenu(a)}
                              onOpen={() => {
                                setInitialCheckout(false);
                                if (!justDragged.current) setOpenAppointment(a.id);
                              }}
                              onPointerDown={(e) => startDrag(e, a, day)}
                              onPointerMove={moveDrag}
                              onPointerUp={() => endDrag(false)}
                              onPointerCancel={() => endDrag(true)}
                            />
                          )}
                        </ResizableItem>
                      );
                    })}
                  {ghost &&
                  ghostEnd &&
                  ghost.staffId === s.id &&
                  (ghost.date === day || (ghostEnd.date === day && ghostEnd.minute > 0)) ? (
                    <div
                      className="event is-ghost"
                      aria-hidden="true"
                      style={
                        {
                          top: px(day === ghost.date ? ghost.minute : 0),
                          height: Math.max(
                            26,
                            px(day === ghostEnd.date ? ghostEnd.minute : DAY) -
                              px(day === ghost.date ? ghost.minute : 0) -
                              2,
                          ),
                          '--svc': colors.get(ghost.appointment.service.id),
                        } as CSSProperties
                      }
                    >
                      <span className="t">
                        {clock(minutesToClock(ghost.minute))}–{clock(ghostEnd.time)}
                      </span>
                      <span className="n">{ghost.appointment.customer?.name ?? '—'}</span>
                      <span className="s">{ghost.appointment.service.name}</span>
                    </div>
                  ) : null}
                  {day === nowLocal.date &&
                  nowLocal.minute >= view.startMin &&
                  nowLocal.minute <= view.endMin ? (
                    <div className="now-line" style={{ top: px(nowLocal.minute) }} />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ padding: '10px 24px' }}>
        <label className="check small">
          <input
            type="checkbox"
            checked={showCancelled}
            onChange={(e) => setShowCancelled(e.target.checked)}
          />
          <span>{t.calendar.showCancelled}</span>
        </label>
        {canDrag ? <p className="small muted hide-mobile">{t.calendar.dragHint}</p> : null}
      </div>

      {moved ? (
        <div className="drop-note" role="status" data-testid="drop-note">
          <span>{moved.text}</span>
          {moved.undo ? (
            <button
              type="button"
              className="btn btn--quiet btn--small"
              onClick={() => {
                const back = moved.undo!;
                setDropped({
                  appointment: back.appointment,
                  grabMinutes: 0,
                  x: 0,
                  y: 0,
                  moved: true,
                  staffId: back.staffId,
                  date: back.date,
                  minute: back.minute,
                });
                void moveNow(back, true);
              }}
            >
              {t.calendar.dropUndo}
            </button>
          ) : null}
          <button
            type="button"
            className="drop-note-close"
            aria-label={t.common.close}
            onClick={() => setMoved(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {blockMenu && (
        <Sheet title={blockMenu.service.name} onClose={() => setBlockMenu(null)}>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              setInitialCheckout(false);
              setOpenAppointment(blockMenu.id);
              setBlockMenu(null);
            }}
          >
            {t.appointment.title}
          </button>
          {!blockMenu.paidAt &&
            (blockMenu.status === 'completed' ||
              (blockMenu.status === 'confirmed' &&
                !blockMenu.awaitingApproval &&
                Date.parse(blockMenu.start) <= now)) &&
            mayVisit(blockMenu.staff.id, 'changeOwnAppointments') && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setInitialCheckout(true);
                  setOpenAppointment(blockMenu.id);
                  setBlockMenu(null);
                }}
              >
                {t.daySummary.checkout}
              </button>
            )}
        </Sheet>
      )}
      {openAppointment ? (
        <AppointmentSheet
          initialCheckout={initialCheckout}
          id={openAppointment}
          base={base}
          staffList={staffList}
          onClose={() => setOpenAppointment(null)}
          onChanged={() => void load(true)}
          onBookAgain={(visit) => {
            // Task 223: the same client, service, specialist and time; the date is picked in the
            // form (today at the earliest).
            setOpenAppointment(null);
            setDraft({
              kind: 'appointment',
              staffId: visit.staff.id,
              date: visit.date > today ? visit.date : today,
              minute: clockToMinutes(visit.time),
              serviceId: visit.service.id,
              customer: visit.customer
                ? { id: visit.customer.id, name: visit.customer.name, phone: visit.customer.phone }
                : undefined,
            });
          }}
        />
      ) : null}
      {openBlock && (
        <ReservationSheet
          block={openBlock}
          conflict={conflict}
          draft={{ ...toLocal(openBlock.start, tz), staffId: openBlock.staffId, kind: 'block' }}
          base={base}
          staffList={staffList}
          onClose={() => setOpenBlock(null)}
          onSaved={(day) => saved(day, true)}
        />
      )}
      {absence && (
        <ReservationSheet
          draft={{ ...absence, kind: 'absence' }}
          base={base}
          staffList={staffList}
          onClose={() => setAbsence(null)}
          onSaved={(day) => saved(day, true)}
        />
      )}
      {moveTarget ? (
        <MoveSheet
          target={moveTarget}
          base={base}
          tz={tz}
          staffList={staffList}
          canOutside={canOutside}
          onClose={() => setMoveTarget(null)}
          onMoved={() => {
            setMoveTarget(null);
            void load(true);
          }}
        />
      ) : null}
      {draft ? (
        <NewItemSheet
          draft={draft}
          base={base}
          services={services}
          staffList={staffList}
          onClose={() => setDraft(null)}
          onCreated={saved}
        />
      ) : null}
    </>
  );
}

function AppointmentBlock({
  appointment: a,
  end,
  top,
  height,
  color,
  dragging,
  onOpen,
  onMenu,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  appointment: Appointment;
  end: string;
  top: number;
  height: number;
  color: string | undefined;
  dragging: boolean;
  onOpen: () => void;
  onMenu: () => void;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}) {
  const { t } = useI18n();
  const clock = useClock();

  const classes = ['event'];
  if (a.status === 'held' || a.awaitingApproval) classes.push('is-held');
  if (a.status === 'completed') classes.push('is-done');
  if (a.status === 'no_show') classes.push('is-noshow');
  if (a.status === 'cancelled') classes.push('is-cancelled');
  if (dragging) classes.push('is-dragging');
  // RP (08.12): the client's wishes as icons on the block, as in the visit sheet.
  const w = a.wishes;
  const wishIcons = [
    w?.mood ? { key: 'mood', icon: MOOD_ICON[w.mood], label: t.wishes.mood[w.mood] } : null,
    w?.drink
      ? { key: 'drink', icon: DRINK_ICON[w.drink], label: visitDrinkLabel(w, t.wishes.drink) }
      : w?.drinkName
        ? { key: 'drink', icon: '🥤', label: w.drinkName }
        : null,
  ].filter((x) => x !== null);
  return (
    <button
      type="button"
      className={classes.join(' ')}
      style={{ top, height, '--svc': color } as CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          onMenu();
        }
      }}
      onClick={onOpen}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <span className="t">
        {clock(a.time)}–{end}
      </span>
      <span className="n">
        {a.clientConfirmedAt && a.status === 'confirmed' ? (
          <span role="img" aria-label={t.reminders.confirmed} title={t.reminders.confirmed}>
            ✓{' '}
          </span>
        ) : null}
        {a.status === 'held'
          ? t.calendar.held
          : `${a.awaitingApproval ? '⏳ ' : ''}${a.customer?.birthdayToday ? '🎂 ' : ''}${a.customer?.name ?? '—'}`}
        {wishIcons.map((wish) => (
          <span
            key={wish.key}
            role="img"
            aria-label={wish.label}
            title={wish.label}
            data-testid="event-wish"
          >
            {' '}
            {wish.icon}
          </span>
        ))}
      </span>
      <span className="s">{a.service.name}</span>
    </button>
  );
}
