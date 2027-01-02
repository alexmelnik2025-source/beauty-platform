'use client';

import type { components } from '@beauty/api-client';
import { useEffect, useState } from 'react';
import { staffCalendarWords } from '../../../shared/staffCalendarWords';
import { api } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { useSubmitLock } from '@/lib/submit-lock';
import { ErrorBox } from '../ui';

type CalendarLink = components['schemas']['StaffCalendarLink'];

export function StaffCalendarLink({ path }: { path: string }) {
  const { t, locale } = useI18n();
  const w = staffCalendarWords[locale];
  const [data, setData] = useState<CalendarLink>();
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const { busy, lock, unlock } = useSubmitLock();

  useEffect(() => {
    let current = true;
    api<CalendarLink>(path).then(
      (value) => {
        if (current) setData(value);
      },
      (e) => {
        if (current) setError(errorText(t, e));
      },
    );
    return () => {
      current = false;
    };
  }, [path, t]);

  async function submit(change?: { otherStaffId: string; linked: boolean }) {
    if (!lock()) return;
    try {
      setData(await api<CalendarLink>(path, change ? { method: 'PUT', body: change } : {}));
      select('');
      setError('');
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      unlock();
    }
  }

  if (error)
    return (
      <section className="section">
        <h3>{w.title}</h3>
        <ErrorBox>{error}</ErrorBox>
        <button
          className="btn btn--quiet"
          type="button"
          disabled={busy}
          onClick={() => void submit()}
        >
          {t.common.retry}
        </button>
      </section>
    );
  if (!data || (!data.linked && !data.choices?.length)) return null;
  const { linked, choices, overlaps } = data;
  return (
    <section className="section" style={{ overflowWrap: 'anywhere' }}>
      {linked ? (
        <>
          <h3 aria-live="polite">
            {w.title} {linked.locationName} · {linked.displayName}
          </h3>
          {overlaps.length > 0 && (
            <>
              <strong>
                {w.overlaps} ({data.timezone})
              </strong>
              <ul>
                {overlaps.map(({ start, end }, i) => (
                  <li key={i}>
                    {start} – {end}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            className="btn btn--quiet"
            disabled={busy}
            onClick={() => void submit({ otherStaffId: linked.id, linked: false })}
          >
            {w.unlink}
          </button>
        </>
      ) : (
        <details>
          <summary>{w.title}</summary>
          {choices.map((row) => (
            <label key={row.id} className="row">
              <input
                type="radio"
                name="otherStaffId"
                disabled={busy}
                checked={selected === row.id}
                onChange={() => select(row.id)}
              />
              <span>
                {row.locationName} · {row.displayName}
              </span>
            </label>
          ))}
          <button
            className="btn"
            type="button"
            disabled={!selected || busy}
            onClick={() => void submit({ otherStaffId: selected, linked: true })}
          >
            {w.link}
          </button>
        </details>
      )}
    </section>
  );
}
