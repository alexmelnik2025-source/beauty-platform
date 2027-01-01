'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { formatDay } from '@/lib/time';
import type { PublicWaitlistEntry } from '@/lib/types';
import { clockText, deviceTimeZone, salonTag } from '@/lib/us';
import { FieldError, LanguageSwitch, RetryBox, Spinner } from '../ui';

/** Task 50: what the client waits for (salon, service, specialist, day) and "leave the list". */
export function WaitlistEntryView({ token }: { token: string }) {
  const { t, locale } = useI18n();
  // The entry does not say where the salon is: the reader's own place decides.
  const tag = salonTag(locale, deviceTimeZone());
  const [entry, setEntry] = useState<PublicWaitlistEntry | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoadError('');
    api<PublicWaitlistEntry>(`/v1/public/waitlist/${token}`, { auth: false })
      .then(setEntry)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) setMissing(true);
        else setLoadError(errorText(t, err));
      });
  }, [token, t]);

  useEffect(load, [load]);

  async function leave() {
    setBusy(true);
    setError('');
    try {
      setEntry(
        await api<PublicWaitlistEntry>(`/v1/public/waitlist/${token}/cancel`, {
          method: 'POST',
          auth: false,
        }),
      );
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  if (missing) {
    return (
      <div className="narrow stack">
        <p className="note">{t.errors.NOT_FOUND}</p>
      </div>
    );
  }
  if (loadError)
    return (
      <div className="narrow stack">
        <RetryBox onRetry={load}>{loadError}</RetryBox>
      </div>
    );
  if (!entry) return <Spinner />;

  const query = new URLSearchParams({ service: entry.serviceId });
  if (entry.staffId) query.set('staff', entry.staffId);
  return (
    <div className="booking">
      <header className="salon-head">
        <div className="salon-head-inner">
          <div className="top">
            <span className="small muted">{t.waitlist.title}</span>
            <LanguageSwitch />
          </div>
          <h1 className="salon-name">{entry.salon.name}</h1>
        </div>
      </header>
      <main className="narrow stack">
        <section className="stack" aria-label={t.waitlist.title}>
          <p>
            <strong>{entry.serviceName}</strong>
            {entry.staffName ? ` · ${entry.staffName}` : ''}
          </p>
          <p className="muted">
            {formatDay(entry.date, tag)}
            {entry.windowFrom && entry.windowTo
              ? `, ${clockText(entry.windowFrom, tag)}–${clockText(entry.windowTo, tag)}`
              : ''}
          </p>
          <p className="note" role="status">
            {
              {
                waiting: t.waitlist.waiting,
                notified: t.waitlist.notified,
                cancelled: t.waitlist.cancelled,
                offered: t.waitlist.offered,
                booked: t.waitlist.booked,
                declined: t.waitlist.declined,
                missed: t.waitlist.missed,
              }[entry.status]
            }
          </p>
          {entry.status === 'waiting' || entry.status === 'offered' ? (
            <>
              <button
                type="button"
                className="btn btn--quiet"
                disabled={busy}
                aria-describedby={error ? 'waitlist-leave-error' : undefined}
                onClick={leave}
              >
                {t.waitlist.leave}
              </button>
              {/* Task 757 (owner's rule: errors where the action is): a refused "Wypisz mnie z
                  listy" is said right under the button, not at the top of the page. */}
              <FieldError id="waitlist-leave-error" text={error} />
            </>
          ) : null}
          <a className="btn" href={`/${locale}/b/${entry.salon.slug}?${query}`}>
            {t.waitlist.book}
          </a>
        </section>
      </main>
    </div>
  );
}
