'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { dialForTimeZone, normalizePhone } from '@/lib/phone';
import { formatDay, formatMoment } from '@/lib/time';
import type { ClientWaitlist as ClientWaitlistList, ClientWaitlistEntry } from '@/lib/types';
import { clockText, isUsTimeZone, salonTag } from '@/lib/us';
import { FieldError } from '../ui';

/**
 * Owner 08.12.2026: the waiting list in "Moje wizyty" — the days the client waits for (with their
 * "od – do"), and a freed time held for them with "Potwierdź" / "Odrzuć" and how long is left.
 * Everything the push and the e-mail say is here too. "Wypisz się" leaves the list for good.
 */
export function ClientWaitlist({
  onSignedOut,
  onBooked,
}: {
  onSignedOut: () => void;
  /** A held time became a visit: the visits above are loaded again. */
  onBooked: () => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<ClientWaitlistEntry[]>([]);
  const [info, setInfo] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await api<ClientWaitlistList>('/v1/client/waitlist', { auth: false });
      setItems(Array.isArray(list?.items) ? list.items : []);
    } catch (err) {
      // Other waitlist failures should not hide the visits.
      if (err instanceof ApiError && err.status === 401) onSignedOut();
    }
  }, [onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  if (items.length === 0 && !info) return null;
  return (
    <section className="stack" aria-label={t.waitlist.title} data-testid="client-waitlist">
      <h2>{t.waitlist.title}</h2>
      {info ? (
        <p className="note" role="status">
          {info}
        </p>
      ) : null}
      <ul className="list">
        {items.map((e) => (
          <WaitlistRow
            key={e.id}
            entry={e}
            onSignedOut={onSignedOut}
            onChanged={(next, message) => {
              setInfo(message);
              setItems((list) =>
                next.status === 'cancelled' || next.status === 'booked'
                  ? list.filter((x) => x.id !== next.id)
                  : list.map((x) => (x.id === next.id ? next : x)),
              );
              if (next.status === 'booked') onBooked();
            }}
            onGone={() => void load()}
          />
        ))}
      </ul>
    </section>
  );
}

function WaitlistRow({
  entry: e,
  onSignedOut,
  onChanged,
  onGone,
}: {
  entry: ClientWaitlistEntry;
  onSignedOut: () => void;
  onChanged: (entry: ClientWaitlistEntry, message: string) => void;
  onGone: () => void;
}) {
  const { t, locale } = useI18n();
  const tag = salonTag(locale, e.salon.timezone);
  const [now, setNow] = useState(() => Date.now());
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ on: 'confirm' | 'decline' | 'leave'; text: string } | null>(
    null,
  );
  const [phoneProblem, setPhoneProblem] = useState('');
  const offer = e.status === 'offered' ? e.offer : null;
  const expiresAt = offer ? Date.parse(offer.expiresAt) : 0;
  const left = offer ? Math.max(0, Math.ceil((expiresAt - now) / 60_000)) : 0;

  const expired = Boolean(offer) && expiresAt <= now;
  useEffect(() => {
    if (!offer || expired) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(15000, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [offer, expiresAt, expired, now]);

  async function answer(kind: 'confirm' | 'decline' | 'leave') {
    if (kind !== 'leave' && Date.now() >= expiresAt) {
      setNow(Date.now());
      return;
    }
    setError(null);
    setPhoneProblem('');
    const dial = isUsTimeZone(e.salon.timezone) ? dialForTimeZone(e.salon.timezone) : undefined;
    const typed = phone.trim() ? normalizePhone(phone, dial) : '';
    if (kind === 'confirm' && offer?.needsPhone && !typed) {
      setPhoneProblem(t.booking.phoneInvalid);
      document.getElementById(`waitlist-phone-${e.id}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const path = kind === 'leave' ? 'cancel' : kind;
      const next = await api<ClientWaitlistEntry>(`/v1/client/waitlist/${e.id}/${path}`, {
        method: 'POST',
        auth: false,
        ...(kind === 'confirm' ? { body: typed ? { phone: typed } : {} } : {}),
      });
      onChanged(
        next,
        kind === 'confirm'
          ? t.waitlist.offerBooked
          : kind === 'decline'
            ? t.waitlist.declinedStay
            : t.waitlist.cancelled,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else if (err instanceof ApiError && err.code === 'OFFER_GONE') {
        setError({ on: kind, text: t.waitlist.offerGone });
        onGone();
      } else if (err instanceof ApiError && err.code === 'PHONE_REQUIRED') {
        setPhoneProblem(t.booking.phoneInvalid);
      } else if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setPhoneProblem(t.booking.phoneInvalid);
      } else setError({ on: kind, text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  }

  const what = `${e.serviceName} · ${formatDay(e.date, tag, { short: true })}`;
  return (
    <li className="list-row list-row--static" data-testid="client-waitlist-entry">
      <span className="grow stack">
        <span>
          <strong>{e.serviceName}</strong>
          <span className="small">
            {formatDay(e.date, tag, { short: true })} ·{' '}
            {e.windowFrom && e.windowTo
              ? `${clockText(e.windowFrom, tag)}–${clockText(e.windowTo, tag)}`
              : t.waitlist.wholeDay}
            {' · '}
            {e.staffName ?? e.salon.name}
          </span>
          <span className="small muted">{e.salon.name}</span>
        </span>
        {offer && !expired ? (
          <span className="stack" role="group" aria-label={t.waitlist.offerTitle}>
            <strong>
              {fill(t.waitlist.offerCard, {
                day: formatDay(offer.date, tag, { short: true }),
                time: clockText(offer.time, tag),
                until: formatMoment(offer.expiresAt, e.salon.timezone, tag),
              })}
            </strong>
            <span className="small" aria-live="polite">
              {fill(t.waitlist.offerLeft, { min: String(left) })} · {offer.staffName}
            </span>
            {offer.needsPhone ? (
              <label className="field">
                <span>{t.waitlist.offerPhone}</span>
                <input
                  id={`waitlist-phone-${e.id}`}
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  aria-invalid={phoneProblem ? true : undefined}
                  aria-describedby={phoneProblem ? `waitlist-phone-error-${e.id}` : undefined}
                  onChange={(ev) => {
                    setPhone(ev.target.value);
                    setPhoneProblem('');
                  }}
                />
                <FieldError id={`waitlist-phone-error-${e.id}`} text={phoneProblem || undefined} />
              </label>
            ) : null}
            <span className="row">
              <button
                type="button"
                className="btn btn--small"
                disabled={busy}
                aria-describedby={error?.on === 'confirm' ? `waitlist-error-${e.id}` : undefined}
                onClick={() => void answer('confirm')}
              >
                {t.waitlist.confirm}
              </button>
              <button
                type="button"
                className="btn btn--quiet btn--small"
                disabled={busy}
                aria-describedby={error?.on === 'decline' ? `waitlist-error-${e.id}` : undefined}
                onClick={() => void answer('decline')}
              >
                {t.waitlist.decline}
              </button>
            </span>
          </span>
        ) : (
          <span className="small muted">
            {expired
              ? t.waitlist.offerGone
              : e.status === 'notified'
                ? t.waitlist.notified
                : t.waitlist.waitingShort}
          </span>
        )}
        <FieldError
          id={`waitlist-error-${e.id}`}
          text={error && error.on !== 'leave' ? error.text : undefined}
        />
      </span>
      <button
        type="button"
        className="link-btn small"
        disabled={busy}
        aria-label={fill(t.waitlist.leaveOne, { what })}
        aria-describedby={error?.on === 'leave' ? `waitlist-leave-error-${e.id}` : undefined}
        onClick={() => void answer('leave')}
      >
        {t.waitlist.leave}
      </button>
      <FieldError
        id={`waitlist-leave-error-${e.id}`}
        text={error?.on === 'leave' ? error.text : undefined}
      />
    </li>
  );
}
