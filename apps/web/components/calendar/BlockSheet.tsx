'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { calendarErrorText, fill, useI18n } from '@/lib/i18n';
import { useCalendarRetry, useSubmitLock } from '@/lib/submit-lock';
import {
  addDays,
  formatDay,
  isLocalTime,
  minutesToClock,
  toLocal,
  zonedToInstant,
} from '@/lib/time';
import type { Staff, TimeBlock, TimeBlockSeries } from '@/lib/types';
import { useSession, useSalonTag } from '../Session';
import { FieldError, Sheet } from '../ui';
import { ReservationTime } from './ReservationTime';

type Moment = { date: string; minute: number; instantMs?: number };
type Draft = Moment & { staffId: string | null; durationMinutes?: number; kind: string };

export function ReservationSheet({
  base,
  staffList,
  draft,
  block,
  conflict = null,
  onClose,
  onSaved,
  onCheckCalendar,
  children,
}: {
  base: string;
  staffList: Staff[];
  draft: Draft;
  block?: TimeBlock;
  /** The block was stretched over visits in the calendar: ask at once. */
  conflict?: { count?: number } | null;
  onClose: () => void;
  onSaved: (date: string) => void;
  onCheckCalendar?: (date: string) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const session = useSession();
  const tz = session.location.timezone;
  const step = session.location.slotStepMinutes || 15;
  const manager = session.role !== 'staff';
  const absence = draft.kind === 'absence';
  const allowedStaff = staffList.filter(
    (s) =>
      s.active &&
      (manager ||
        (absence
          ? session.permissions.manageTeam
          : session.permissions.frontDesk ||
            (s.userId === session.me.user.id && session.permissions.blockOwnTime))),
  );
  const editable = !block || manager || allowedStaff.some((s) => s.id === block.staffId);
  const instant = (m: Moment, original?: string) => {
    if (!m.date) return NaN;
    if (m.instantMs !== undefined) return m.instantMs;
    if (original) {
      const was = toLocal(original, tz);
      if (was.date === m.date && was.minute === m.minute) return Date.parse(original);
    }
    return zonedToInstant(m.date, m.minute, tz);
  };
  const momentAt = (instantMs: number) => ({ ...toLocal(instantMs, tz), instantMs });
  const [start, setStart] = useState<Moment>(block ? toLocal(block.start, tz) : draft);
  const [end, setEnd] = useState<Moment>(() =>
    block
      ? toLocal(block.end, tz)
      : momentAt(instant(start) + (draft.durationMinutes ?? 60) * 60000),
  );
  const [staffId, setStaffId] = useState(
    block
      ? (block.staffId ?? '')
      : ((allowedStaff.find((s) => s.id === draft.staffId) ?? allowedStaff[0])?.id ?? ''),
  );
  const mayCheckVisits =
    manager ||
    session.permissions.viewAllAppointments ||
    staffList.find((s) => s.id === staffId)?.userId === session.me.user.id;
  const [reason, setReason] = useState(block?.reason ?? '');
  const [repeat, setRepeat] = useState(false);
  const [weeks, setWeeks] = useState(8);
  const [skipped, setSkipped] = useState<TimeBlockSeries | null>(null);
  const [wholeDay, setWholeDay] = useState(false);
  const [confirm, setConfirm] = useState<'one' | 'series' | null>(null);
  // "There are visits here": the time is blocked over them only after this warning.
  const [visits, setVisits] = useState(conflict);
  // Exactly what was agreed to; a retry after a lost answer repeats it, any change asks again.
  const agreed = useRef('');
  const [problem, setProblem] = useState<{ at: string; text: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const { busy, lock, unlock } = useSubmitLock();
  const { key, checkDay, failed } = useCalendarRetry();
  const from = instant(start, block?.start);
  const until = instant(end, block?.end);
  const duration = (until - from) / 60000;
  const period = [
    Math.floor(duration / 60) ? Math.floor(duration / 60) + ' ' + t.reservation.hourUnit : '',
    duration % 60 ? (duration % 60) + ' ' + t.common.minutes : '',
  ]
    .filter(Boolean)
    .join(' ');
  function changeStart(next: Moment) {
    setProblem(null);
    const time = instant(next);
    if (Number.isFinite(time)) setEnd(momentAt(time + (duration > 0 ? duration : 60) * 60000));
    setStart(next);
  }
  function fail(at: string, text: string) {
    setProblem({ at, text });
    requestAnimationFrame(() => {
      const field = form.current?.querySelector(`[data-field="${at}"]`);
      const selector = at === 'end' && end.date ? 'select,[role=listbox]' : 'input,select';
      Array.from(field?.querySelectorAll<HTMLElement>(selector) ?? [])
        .find((el) => el.getClientRects().length)
        ?.focus();
    });
  }
  async function save(e?: FormEvent) {
    e?.preventDefault();
    const anyway = !e;
    if (!editable || skipped) return;
    if (!start.date) return fail('start', t.onboarding.fieldRequired);
    if (!wholeDay && !end.date) return fail('end', t.onboarding.fieldRequired);
    if (!wholeDay && !isLocalTime(from, start.date, start.minute, tz))
      return fail('start', t.errors.missingHour);
    if (!wholeDay && !isLocalTime(until, end.date, end.minute, tz))
      return fail('end', t.errors.missingHour);
    if (!wholeDay && !(duration > 0)) return fail('end', t.team.specialBadTime);
    if (repeat && !(Number.isInteger(weeks) && weeks >= 2 && weeks <= 26))
      return fail('weeks', fill(t.guard.numberRange, { min: '2', max: '26' }));
    if (!staffId && (!manager || absence)) return fail('staff', t.onboarding.fieldRequired);
    if (!lock()) return;
    setProblem(null);
    setVisits(null);
    const content = JSON.stringify([from, until, wholeDay, staffId, reason, repeat && weeks]);
    if (anyway) agreed.current = content;
    const allow = agreed.current === content;
    try {
      if (absence) {
        const local = (m: Moment) => m.date + 'T' + minutesToClock(m.minute);
        await api(`${base}/staff/${staffId}/time-off`, {
          method: 'POST',
          idempotencyKey: key,
          body: {
            start: wholeDay ? start.date + 'T00:00' : local(start),
            end: wholeDay ? addDays(start.date, 1) + 'T00:00' : local(end),
            note: reason || undefined,
            ...(mayCheckVisits && !allow ? { checkAppointments: true } : {}),
          },
        });
      } else {
        const body = {
          staffId: staffId || null,
          start: new Date(from).toISOString(),
          end: new Date(until).toISOString(),
          ...(allow ? { allowAppointments: true } : {}),
        };
        if (block)
          await api(`${base}/time-blocks/${block.id}`, {
            method: 'PATCH',
            body: { ...body, reason: reason || null, version: block.version },
          });
        else if (repeat) {
          const result = await api<TimeBlockSeries>(`${base}/time-blocks/series`, {
            method: 'POST',
            idempotencyKey: key,
            body: { ...body, reason: reason || undefined, weeks },
          });
          if (result.skippedDates.length) {
            setSkipped(result);
            return;
          }
        } else
          await api(`${base}/time-blocks`, {
            method: 'POST',
            idempotencyKey: key,
            body: { ...body, reason: reason || undefined },
          });
      }
      onSaved(start.date);
    } catch (err) {
      if (!block && failed(err, start.date)) return;
      if (err instanceof ApiError && err.code === 'APPOINTMENTS_IN_THE_WAY') {
        setVisits({ count: err.affectedCount });
        return;
      }
      setProblem({ at: 'save', text: calendarErrorText(t, err) });
    } finally {
      unlock();
    }
  }
  async function remove() {
    if (!block || !confirm || !lock()) return;
    const at = confirm;
    setConfirm(null);
    setProblem(null);
    try {
      await api(`${base}/time-blocks/${at === 'series' ? 'series/' + block.seriesId : block.id}`, {
        method: 'DELETE',
      });
      onSaved(start.date);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_FOUND') onSaved(start.date);
      else setProblem({ at, text: calendarErrorText(t, err) });
    } finally {
      unlock();
    }
  }
  const removeButton = (at: 'one' | 'series') => (
    <button
      type="button"
      className={at === 'one' ? 'btn btn--danger' : 'btn btn--quiet'}
      disabled={busy}
      aria-describedby={problem?.at === at ? 'block-remove-error' : undefined}
      onClick={() => {
        setConfirm(at);
        setProblem(null);
      }}
    >
      {at === 'series' ? t.appointment.removeSeries : t.appointment.removeBlock}
    </button>
  );
  if (checkDay)
    return (
      <Sheet title={absence ? t.reservation.absence : t.reservation.title} onClose={onClose}>
        <div className="stack">
          <p role="alert">{t.errors.checkCalendar}</p>
          <button
            type="button"
            className="btn"
            onClick={() => (onCheckCalendar ? onCheckCalendar(checkDay) : onClose())}
          >
            {t.nav.calendar}
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet
      title={absence ? t.reservation.absence : t.reservation.title}
      onClose={onClose}
      footer={
        block && editable ? (
          <>
            {confirm ? (
              <>
                <p role="alert">{t.reservation.irreversible}</p>
                <button className="btn btn--danger" onClick={remove}>
                  {confirm === 'series' ? t.appointment.removeSeries : t.appointment.removeBlock}
                </button>
                <button className="btn btn--quiet" onClick={() => setConfirm(null)}>
                  {t.common.cancel}
                </button>
              </>
            ) : (
              <>
                {removeButton('one')}
                {block.seriesId && removeButton('series')}
              </>
            )}
            <FieldError
              id="block-remove-error"
              text={problem && ['one', 'series'].includes(problem.at) ? problem.text : undefined}
            />
          </>
        ) : undefined
      }
    >
      {children}
      <form className="form" noValidate onSubmit={save} ref={form}>
        <fieldset
          className="form"
          style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          disabled={!editable || busy || !!skipped || !!visits}
        >
          {absence && (
            <label className="check">
              <input
                type="checkbox"
                checked={wholeDay}
                onChange={(e) => setWholeDay(e.target.checked)}
              />
              {t.reservation.wholeDay}
            </label>
          )}
          {(['start', 'end'] as const).map((at) => {
            if (wholeDay && at === 'end') return null;
            const label = t.reservation[at],
              value = at === 'start' ? start : end;
            const change =
              at === 'start'
                ? changeStart
                : (next: Moment) => {
                    setProblem(null);
                    setEnd(next);
                  };
            return (
              <div key={at} className="field" data-field={at}>
                <strong>{label}</strong>
                <input
                  type="date"
                  aria-label={label + ' · ' + t.appointment.date}
                  value={value.date}
                  onChange={(e) => change({ minute: value.minute, date: e.target.value })}
                />
                {!wholeDay && (
                  <ReservationTime
                    label={label}
                    minute={value.minute}
                    step={step}
                    change={(minute) => change({ date: value.date, minute })}
                    invalid={problem?.at === at}
                  />
                )}
                <FieldError
                  id={at === 'end' ? 'reservation-range-error' : 'reservation-start-error'}
                  text={problem?.at === at ? problem.text : undefined}
                />
              </div>
            );
          })}
          {!wholeDay && duration > 0 && (
            <strong>
              {t.reservation.period}: {period}
            </strong>
          )}
          <label className="field" data-field="staff">
            <span>{t.reservation.employee}</span>
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              {(manager && !absence) || block?.staffId === null ? (
                <option value="">{t.calendar.wholeSalon}</option>
              ) : null}
              {staffList
                .filter((s) => s.id === block?.staffId || allowedStaff.includes(s))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
            </select>
            <FieldError
              id="reservation-staff-error"
              text={problem?.at === 'staff' ? problem.text : undefined}
            />
          </label>
          <label className="field">
            {t.reservation.optionalReason}
            <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {!block && !absence && (
            <label className="check">
              <input
                type="checkbox"
                checked={repeat}
                onChange={(e) => setRepeat(e.target.checked)}
              />
              {t.appointment.repeatWeekly}
            </label>
          )}
          {block?.seriesId && <p>{t.appointment.weeklySeries}</p>}
          {repeat && (
            <label className="field" data-field="weeks">
              {t.appointment.repeatWeeks}
              <input
                type="number"
                min={2}
                max={26}
                value={weeks}
                aria-invalid={problem?.at === 'weeks' || undefined}
                aria-describedby={problem?.at === 'weeks' ? 'reservation-weeks-error' : undefined}
                onChange={(e) => {
                  setWeeks(Number(e.target.value));
                  setProblem(null);
                }}
              />
              <FieldError
                id="reservation-weeks-error"
                text={problem?.at === 'weeks' ? problem.text : undefined}
              />
              <span className="small muted">{t.appointment.repeatHint}</span>
            </label>
          )}
        </fieldset>
        {visits && !busy ? (
          <div className="note stack" role="alertdialog" aria-labelledby="block-visits">
            <strong id="block-visits">{t.reservation.visitsTitle}</strong>
            <p>
              {visits.count
                ? fill(t.reservation.visitsText, { count: String(visits.count) })
                : t.reservation.visitsTextUnknown}
            </p>
            <button type="button" className="btn" onClick={() => void save()}>
              {t.reservation.blockAnyway}
            </button>
            <button
              type="button"
              className="btn btn--quiet"
              autoFocus
              onClick={() => setVisits(null)}
            >
              {t.reservation.goBack}
            </button>
          </div>
        ) : skipped ? (
          <div className="note" role="status">
            {fill(t.appointment.skippedWeeks, {
              count: String(skipped.items.length),
              dates: skipped.skippedDates.map((d) => formatDay(d, tag)).join(', '),
            })}
            <button type="button" className="btn" onClick={() => onSaved(start.date)}>
              {t.appointment.done}
            </button>
          </div>
        ) : (
          editable && (
            <button
              className="btn"
              disabled={busy}
              aria-describedby={problem?.at === 'save' ? 'reservation-save-error' : undefined}
            >
              {t.common.save}
            </button>
          )
        )}
        <FieldError
          id="reservation-save-error"
          text={problem?.at === 'save' ? problem.text : undefined}
        />
      </form>
    </Sheet>
  );
}
