'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { calendarErrorText, useI18n } from '@/lib/i18n';
import { formatDay, minutesToClock, toLocal, zonedToInstant } from '@/lib/time';
import type { Appointment, Staff } from '@/lib/types';
import { FieldError, Sheet } from '../ui';
import { useSalonTag, useClock } from '../Session';

/** Where a visit was dropped in the calendar (task 221). */
export interface MoveTarget {
  appointment: Appointment;
  date: string;
  staffId: string;
  minute: number;
}

/**
 * Task 221: after a visit is dragged to another time or specialist, the salon confirms the
 * move. It goes through the same "reschedule" call as "Przenieś" in the visit card, so the
 * server checks the rights, the specialist's services, collisions and working hours; outside
 * working hours the move is offered again with "save outside working hours" for those allowed.
 */
export function MoveSheet({
  target,
  base,
  tz,
  staffList,
  canOutside,
  onClose,
  onMoved,
}: {
  target: MoveTarget;
  base: string;
  tz: string;
  staffList: Staff[];
  canOutside: boolean;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const clock = useClock();
  const a = target.appointment;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [askOutside, setAskOutside] = useState(false);
  const [outside, setOutside] = useState(false);
  const [key] = useState(newIdempotencyKey);
  /**
   * Task 723 (owner's rule: errors at the field): "outside working hours" is said under the
   * "Zapisz także poza godzinami pracy" choice, which gets the cursor; "Przenieś wizytę" is not
   * silently off until it is ticked.
   */
  const [outsideError, setOutsideError] = useState('');

  useEffect(() => {
    if (outsideError) document.getElementById('move-outside')?.focus();
  }, [outsideError]);

  const name = (id: string) =>
    staffList.find((s) => s.id === id)?.displayName ?? a.staff.displayName;
  const targetStart = zonedToInstant(target.date, target.minute, tz);
  const endTime = (start: number) => clock(toLocal(start + a.durationMinutes * 60000, tz).time);
  const was = `${clock(a.time)}–${endTime(Date.parse(a.start))} · ${a.staff.displayName}`;
  const will = `${clock(minutesToClock(target.minute))}–${endTime(targetStart)} · ${name(target.staffId)}`;

  async function save() {
    if (askOutside && !outside) {
      document.getElementById('move-outside')?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`${base}/appointments/${a.id}/reschedule`, {
        method: 'POST',
        // A new key once the salon allows "outside working hours": it is a different request.
        idempotencyKey: outside ? `${key}-outside` : key,
        body: {
          version: a.version,
          start: new Date(targetStart).toISOString(),
          staffId: target.staffId,
          allowOutsideHours: outside,
        },
      });
      onMoved();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OUTSIDE_WORKING_HOURS' && canOutside) {
        setAskOutside(true);
        setOutsideError(calendarErrorText(t, err));
        return;
      }
      setError(calendarErrorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={t.calendar.moveTitle}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            aria-describedby={error ? 'move-save-error' : undefined}
            onClick={() => void save()}
          >
            {t.appointment.saveMove}
          </button>
          {/* Task 832 (owner's rule: errors where the action is): a refused move is said under
              "Przenieś wizytę", not in the middle of the sheet. */}
          <FieldError id="move-save-error" text={error} />
        </>
      }
    >
      <div>
        <strong>{a.customer?.name ?? '—'}</strong>
        <div className="muted">{a.service.name}</div>
        <div className="muted">{formatDay(target.date, tag)}</div>
      </div>
      <dl className="kv" data-testid="move-summary">
        <dt>{t.calendar.moveWas}</dt>
        <dd>{was}</dd>
        <dt>{t.calendar.moveWill}</dt>
        <dd>
          <strong>{will}</strong>
        </dd>
      </dl>
      {askOutside ? (
        <div>
          <label className="check">
            <input
              id="move-outside"
              type="checkbox"
              checked={outside}
              aria-invalid={(Boolean(outsideError) && !outside) || undefined}
              aria-describedby={outsideError && !outside ? 'move-outside-error' : undefined}
              onChange={(e) => setOutside(e.target.checked)}
            />
            <span>{t.appointment.outsideHours}</span>
          </label>
          <FieldError id="move-outside-error" text={outside ? undefined : outsideError} />
        </div>
      ) : null}
    </Sheet>
  );
}
