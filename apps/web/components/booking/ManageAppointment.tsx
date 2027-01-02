'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { StoreLinks } from '@/lib/install-banner';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { withTax } from '@/lib/client-tax';
import { errorText, fill, useI18n, useSalonWords } from '@/lib/i18n';
import { formatPhone } from '@/lib/phone';
import { addDays, formatDay, formatMoment, formatPrice, todayIn, weekdayShort } from '@/lib/time';
import { addressText, clockText, salonTag } from '@/lib/us';
import type { PublicAppointment, Slot, VisitPhotoList } from '@/lib/types';
import { ErrorBox, FieldError, LanguageSwitch, RetryBox, Spinner } from '../ui';
import { downloadIcs } from './ics';
import { VisitReviewForm } from '../reviews/VisitReviewForm';
import { VisitProductsByLink } from './VisitProductsByLink';
import { UsedProductsByLink } from './UsedProductsByLink';
import { CancelledVisitProducts } from './CancelledVisitProducts';
import { asksWishes, WishesPicker } from '../wishes/WishesPicker';
import type { VisitWishes } from '../wishes/wishes';
import { directionsLink } from './SalonProfile';
import { ShareVisit } from './ShareVisit';

type Mode = 'view' | 'move' | 'cancel';

/** The "manage my appointment" page behind the secret link from the email. */
export function ManageAppointment({
  stores,
  token,
  action,
  start,
}: {
  stores: StoreLinks;
  token: string;
  action?: string | null;
  start?: string | null;
}) {
  const endpoint = `/v1/public/appointments/${token}`;
  // Task 20: the server's .ics keeps the same event when the visit moves (UID + SEQUENCE).
  return (
    <AppointmentManager
      key={endpoint}
      endpoint={endpoint}
      stores={stores}
      calendarHref={`${endpoint}/calendar.ics`}
      action={action}
      reminderStart={start}
      usedProducts
    />
  );
}

/** Opening the reminder action submits attendance for its original time; GET remains read-only. */
function AttendanceConfirmation({ endpoint, start }: { endpoint: string; start: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'pending' | 'done' | 'failed'>('pending');
  // The error itself, not its text: a change of words must not send the answer again.
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (state !== 'pending') return;
    let active = true;
    api(`${endpoint}/attendance`, { method: 'POST', auth: false, body: { start } })
      .then(() => {
        if (active) setState('done');
      })
      .catch((err) => {
        if (active) {
          setError(err);
          setState('failed');
        }
      });
    return () => {
      active = false;
    };
  }, [endpoint, start, state]);
  if (state === 'pending') return <Spinner />;
  if (state === 'done')
    return (
      <p className="note" role="status">
        ✓ {t.reminders.success}
      </p>
    );
  return (
    <div>
      <ErrorBox>{errorText(t, error)}</ErrorBox>
      <button type="button" className="btn btn--quiet" onClick={() => setState('pending')}>
        {t.common.retry}
      </button>
    </div>
  );
}

/**
 * View, move and cancel one appointment as the client. `endpoint` is the API path of the
 * appointment (manage link or the "My visits" app); cancel and reschedule live under it.
 */
export function AppointmentManager<T extends PublicAppointment>({
  endpoint,
  stores,
  calendarHref,
  title,
  top,
  extra,
  signIn,
  usedProducts = false,
  action,
  reminderStart,
}: {
  endpoint: string;
  action?: string | null;
  stores: StoreLinks;
  reminderStart?: string | null;
  /** Task Q3 (screen C): "Na wizycie użyto" under the review, by the visit link. */
  usedProducts?: boolean;
  /** The visit as an .ics file from the server; without it the file is made in the browser. */
  calendarHref?: string;
  /** Small caption above the salon name. */
  title?: string;
  /** Shown first in the page body (e.g. a link back to the list). */
  top?: ReactNode;
  signIn?: (retry: () => void) => ReactNode;
  /** Extra actions below the appointment (e.g. "book again"); `update` shows a changed appointment. */
  extra?: (appointment: T, update: (changed: T) => void) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const [a, setA] = useState<T | null>(null);
  const tag = salonTag(locale, a?.timezone);
  useSalonWords(a?.timezone);
  const [signedOut, setSignedOut] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [missing, setMissing] = useState(false);
  const [mode, setMode] = useState<Mode>('view');

  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  /**
   * Task 833 (owner's rule: errors where the action is): a refused "Tak, przenieś" is said under
   * that button in the proposal (the proposed time stays), a refused "Tak, odwołaj" under that
   * button (the reason stays) — not as a box at the top of the panel or above the buttons.
   */
  const [actionError, setActionError] = useState<{ at: 'move' | 'cancel'; text: string } | null>(
    null,
  );
  const errorAt = (at: 'move' | 'cancel') => (actionError?.at === at ? actionError.text : '');
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [day, setDay] = useState('');
  /** The time the client tapped; moving waits for "Yes" (owner test T11). */
  const [pending, setPending] = useState<Slot | null>(null);
  /** Task 720: bumped to ask for the free times again (the chosen one was just taken). */
  const [slotsAsked, setSlotsAsked] = useState(0);
  /** The free times could not be loaded: said in their place, with "Spróbuj ponownie". */
  const [slotsError, setSlotsError] = useState('');

  /**
   * Task 720 (owner's rule: errors at the field): a panel opens and closes with a clean error
   * line, so the answer to "Zmień termin" / "Odwołaj wizytę" is said in that panel, by its
   * buttons, and the answer to the visit's page stays above the visit.
   */
  const openMode = useCallback((next: Mode) => {
    setError('');
    setActionError(null);
    setMode(next);
  }, []);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const visit = await api<T>(endpoint, { auth: false });
      setA(visit);
      setSignedOut(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setSignedOut(true);
      else if (error instanceof ApiError && [403, 404, 410].includes(error.status))
        setMissing(true);
      else {
        setA(null);
        setLoadError(errorText(t, error));
      }
    }
  }, [endpoint, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openedAction = useRef(false);
  useEffect(() => {
    if (!a || openedAction.current) return;
    openedAction.current = true;
    if (a.canChange && (action === 'move' || action === 'cancel')) openMode(action);
  }, [a, action, openMode]);

  useEffect(() => {
    if (mode !== 'move' || !a) return;
    let active = true;
    const from = todayIn(a.timezone);
    setSlots(null);
    setSlotsError('');
    setPending(null);
    api<{ slots: Slot[] }>(`/v1/public/locations/${a.salon.slug}/availability`, {
      auth: false,
      query: { serviceId: a.service.id, staffId: a.staff.id, from, to: addDays(from, 20) },
    })
      .then((res) => {
        if (!active) return;
        setSlots(res.slots);
        // Asked again after a taken time: the client stays on the day they were looking at.
        setDay((was) => (res.slots.some((x) => x.date === was) ? was : (res.slots[0]?.date ?? '')));
      })
      .catch((err) => {
        if (active) setSlotsError(errorText(t, err));
      });
    return () => {
      active = false;
    };
  }, [mode, a, t, slotsAsked]);

  // "Zmień termin" and "Odwołaj wizytę" give way to their panel: keyboard focus goes into the
  // panel, and back to the button when the client returns (or to the visit summary when the
  // button is gone — the visit was cancelled).
  const panelRef = useRef<HTMLElement>(null);
  const moveRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const lastMode = useRef<Mode>('view');
  useEffect(() => {
    const was = lastMode.current;
    lastMode.current = mode;
    if (mode !== 'view') {
      panelRef.current?.focus();
      return;
    }
    if (was === 'view') return;
    const opener = (was === 'move' ? moveRef : cancelRef).current;
    if (opener) opener.focus();
    else summaryRef.current?.focus();
  }, [mode]);

  // The question stands under all the free times (forty on a whole free day): the client is taken
  // to it, and back to the tapped time after "Nie".
  const questionRef = useRef<HTMLDivElement>(null);
  const tapped = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (pending) questionRef.current?.focus();
  }, [pending]);

  // A lost response leaves the outcome unknown. Retry only the same visit and payload.
  const retry = useRef<{ request: string; key: string } | null>(null);
  async function run(
    at: 'move' | 'cancel',
    body: { start: string } | { reason?: string },
    done: string,
  ) {
    const url = endpoint + (at === 'move' ? '/reschedule' : '/cancel');
    const request = JSON.stringify([url, a?.start, body]);
    if (retry.current?.request !== request) retry.current = { request, key: newIdempotencyKey() };
    setBusy(true);
    setError('');
    setActionError(null);
    try {
      setA(
        await api<T>(url, { method: 'POST', auth: false, idempotencyKey: retry.current.key, body }),
      );
      retry.current = null;
      setMessage(done);
      setMode('view');
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) retry.current = null;
      const text = errorText(t, err);
      const tooLate = err instanceof ApiError && err.code === 'TOO_LATE_TO_CHANGE';
      const taken = err instanceof ApiError && err.code === 'SLOT_TAKEN';
      // The visit's page and the free times keep their answer above them; any other refusal is
      // said under the pressed button.
      if (tooLate || taken) setError(text);
      else setActionError({ at, text });
      if (tooLate) {
        // Nothing can be changed any more: back to the visit, where the error stands above it
        // with "Zmiana tylko telefonicznie" and the salon's phone.
        await load();
        setMode('view');
      } else if (taken) {
        // Task 720: the time went to someone else meanwhile — the proposal closes and the free
        // times are asked again, so the client is not left tapping a time that is gone.
        setPending(null);
        setSlotsAsked((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  if (missing || (signedOut && !signIn)) {
    return (
      <div className="narrow stack">
        {top}
        <p className="note">{t.errors.NOT_FOUND}</p>
      </div>
    );
  }
  if (signedOut && signIn) return <div className="narrow stack">{signIn(() => void load())}</div>;
  if (loadError)
    return (
      <div className="narrow stack">
        {top}
        <ErrorBox>{loadError}</ErrorBox>
        <button type="button" className="btn btn--quiet" onClick={() => void load()}>
          {t.common.retry}
        </button>
      </div>
    );
  if (!a) return <Spinner />;

  const until = formatMoment(a.changeableUntil, a.timezone, tag, {
    day: 'numeric',
    month: 'long',
  });
  const days = Array.from(new Set((slots ?? []).map((s) => s.date)));

  return (
    <div className="booking">
      <header className="salon-head">
        <div className="salon-head-inner">
          <div className="top">
            <span className="small muted">{title ?? t.manage.title}</span>
            <LanguageSwitch />
          </div>
          <h1 className="salon-name">{a.salon.name}</h1>
          <span className="muted small">{addressText(a.salon)}</span>
        </div>
      </header>
      <main className="narrow stack">
        {top}
        {message ? (
          <p className="note" role="status">
            {message}
          </p>
        ) : null}
        {mode === 'view' ? <ErrorBox>{error}</ErrorBox> : null}
        <div className="summary" ref={summaryRef} tabIndex={-1}>
          <span className="big">
            {clockText(a.time, tag)} · {formatDay(a.date, tag, { short: true })}
          </span>
          <span>
            {a.service.name} · {a.staff.displayName} ·{' '}
            {withTax(
              formatPrice(a.service.priceGrosze - a.discountGrosze, a.currency, tag),
              a.plusTax,
              locale,
            )}
          </span>
          <span className="small">{t.appointment.status[a.status]}</span>
        </div>
        {action === 'confirm' && reminderStart ? (
          <AttendanceConfirmation
            key={endpoint + reminderStart}
            endpoint={endpoint}
            start={reminderStart}
          />
        ) : null}
        {a.awaitingApproval ? (
          <p className="small">
            <strong>⏳ {t.manage.awaitingApproval}</strong>
          </p>
        ) : null}

        {a.status === 'confirmed' && mode === 'view' ? (
          <>
            <p className="small muted">
              {a.canChange ? fill(t.manage.changeUntil, { time: until }) : t.manage.tooLate}
            </p>
            {calendarHref ? (
              <a className="btn btn--quiet btn--block" href={calendarHref} download>
                {t.booking.addToCalendar}
              </a>
            ) : (
              <button
                type="button"
                className="btn btn--quiet btn--block"
                onClick={() => downloadIcs(a)}
              >
                {t.booking.addToCalendar}
              </button>
            )}
            <a
              className="btn btn--quiet btn--block"
              href={directionsLink(a.salon)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.booking.directions}
            </a>
            <ShareVisit visit={a} />
            {a.canChange ? (
              <>
                <button
                  type="button"
                  className="btn btn--block"
                  ref={moveRef}
                  onClick={() => openMode('move')}
                >
                  {t.manage.move}
                </button>
                <button
                  type="button"
                  className="btn btn--danger btn--block"
                  ref={cancelRef}
                  onClick={() => openMode('cancel')}
                >
                  {t.manage.cancel}
                </button>
              </>
            ) : a.salon.phone ? (
              <a className="btn btn--quiet btn--block" href={`tel:${a.salon.phone}`}>
                {formatPhone(a.salon.phone)}
              </a>
            ) : null}
          </>
        ) : null}

        {mode === 'view' ? (
          <VisitPhotosByLink
            key={`photos-${a.id}`}
            endpoint={endpoint}
            canRemove={a.canChangeWishes}
            timeZone={a.timezone}
          />
        ) : null}

        {/* Task Q3: products put aside for the visit, picked up and paid at the salon. */}
        {mode === 'view' && a.status !== 'cancelled' ? (
          <VisitProductsByLink
            stores={stores}
            slug={a.salon.slug}
            key={`products-${a.id}`}
            endpoint={endpoint}
          />
        ) : null}

        {mode === 'view' && a.canChangeWishes && asksWishes(a.wishQuestions) ? (
          <WishesEditor
            key={a.id}
            endpoint={endpoint}
            appointment={a}
            onSaved={(changed) => {
              setA(changed);
              setMessage(t.wishStep.saved);
            }}
          />
        ) : null}

        {mode === 'view' && a.status !== 'cancelled' ? (
          <VisitReviewForm
            key={`review-${a.id}`}
            endpoint={`${endpoint}/review`}
            staffName={a.staff.displayName}
            timeZone={a.timezone}
          />
        ) : null}

        {/* Task Q3: a cancelled visit had products waiting — book a new time, they come along. */}
        {mode === 'view' && a.status === 'cancelled' ? (
          <CancelledVisitProducts key={`move-${a.id}`} endpoint={endpoint} visit={a} />
        ) : null}

        {/* Task Q3 (screen C): what the specialist used — put aside for the next visit. */}
        {mode === 'view' && usedProducts && a.status === 'completed' ? (
          <UsedProductsByLink
            key={`used-${a.id}`}
            endpoint={endpoint}
            slug={a.salon.slug}
            timeZone={a.timezone}
          />
        ) : null}

        {mode === 'view' && extra ? extra(a, setA) : null}

        {mode === 'cancel' ? (
          <form
            className="form"
            ref={(el) => {
              panelRef.current = el;
            }}
            tabIndex={-1}
            aria-label={t.manage.cancel}
            onSubmit={(e) => {
              e.preventDefault();
              void run('cancel', reason ? { reason } : {}, t.manage.cancelled);
            }}
          >
            <label className="field">
              <span>{t.manage.cancelReason}</span>
              <textarea
                value={reason}
                maxLength={300}
                onChange={(e) => {
                  setReason(e.target.value);
                  setActionError(null);
                }}
              />
            </label>
            <ErrorBox>{error}</ErrorBox>
            <div className="row">
              <button type="button" className="btn btn--quiet" onClick={() => openMode('view')}>
                {t.manage.keep}
              </button>
              <button
                className="btn btn--danger"
                disabled={busy}
                aria-describedby={errorAt('cancel') ? 'manage-cancel-error' : undefined}
              >
                {t.manage.confirmCancel}
              </button>
            </div>
            <FieldError id="manage-cancel-error" text={errorAt('cancel')} />
          </form>
        ) : null}

        {mode === 'move' ? (
          <section className="stack" ref={panelRef} tabIndex={-1} aria-label={t.manage.move}>
            <ErrorBox>{error}</ErrorBox>
            {slotsError ? (
              <RetryBox onRetry={() => setSlotsAsked((n) => n + 1)}>{slotsError}</RetryBox>
            ) : slots === null ? (
              <Spinner />
            ) : slots.length === 0 ? (
              <p className="note">{t.booking.noSlotsAtAll}</p>
            ) : (
              <>
                <div className="day-strip" role="group" aria-label={t.booking.stepTime}>
                  {days.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={d === day}
                      aria-label={formatDay(d, tag)}
                      onClick={() => {
                        setDay(d);
                        setPending(null);
                        setActionError(null);
                      }}
                    >
                      <span>{weekdayShort(d, tag)}</span>
                      <b>{Number(d.slice(8))}</b>
                    </button>
                  ))}
                </div>
                <div className="times">
                  {slots
                    .filter((s) => s.date === day)
                    .map((s) => (
                      <button
                        key={s.start}
                        type="button"
                        disabled={busy}
                        aria-pressed={pending?.start === s.start}
                        onClick={(e) => {
                          tapped.current = e.currentTarget;
                          setPending(s);
                          setActionError(null);
                        }}
                      >
                        {clockText(s.time, tag)}
                      </button>
                    ))}
                </div>
                {pending ? (
                  <div
                    className="summary"
                    role="alertdialog"
                    aria-label={t.manage.move}
                    ref={questionRef}
                    tabIndex={-1}
                  >
                    <span>
                      {fill(t.manage.moveConfirm, {
                        time: clockText(pending.time, tag),
                        day: formatDay(pending.date, tag, { short: true }),
                      })}
                    </span>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn--quiet"
                        disabled={busy}
                        onClick={() => {
                          setPending(null);
                          setActionError(null);
                          tapped.current?.focus();
                        }}
                      >
                        {t.manage.moveNo}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        aria-describedby={errorAt('move') ? 'manage-move-error' : undefined}
                        onClick={() => void run('move', { start: pending.start }, t.manage.moved)}
                      >
                        {t.manage.moveYes}
                      </button>
                    </div>
                    <FieldError id="manage-move-error" text={errorAt('move')} />
                  </div>
                ) : null}
              </>
            )}
            <button type="button" className="link-btn small" onClick={() => openMode('view')}>
              {t.common.back}
            </button>
          </section>
        ) : null}
      </main>
    </div>
  );
}

/** Task 80: the client changes the wishes for the visit until it starts. */
function WishesEditor<T extends PublicAppointment>({
  endpoint,
  appointment,
  onSaved,
}: {
  endpoint: string;
  appointment: T;
  onSaved: (changed: T) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState<VisitWishes>(appointment.wishes);
  const [busy, setBusy] = useState(false);
  /**
   * Task 775 (owner's rule: errors where the action is): a refused "Zapisz życzenia" is said
   * under that button, not as a box above the questions; the answers stay as chosen.
   */
  const [error, setError] = useState('');
  return (
    <form
      className="form section"
      aria-labelledby="wishes-edit-title"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        api<T>(`${endpoint}/wishes`, {
          method: 'PUT',
          auth: false,
          body: {
            mood: value.mood,
            ...(value.drink === appointment.wishes.drink &&
            value.drinkId === appointment.wishes.drinkId
              ? {}
              : { drink: value.drink, drinkId: value.drinkId }),
            note: value.note ?? '',
          },
        })
          .then(onSaved)
          .catch((err) => setError(errorText(t, err)))
          .finally(() => setBusy(false));
      }}
    >
      <h2 id="wishes-edit-title">{t.wishStep.title}</h2>
      <WishesPicker
        questions={appointment.wishQuestions}
        value={value}
        onChange={(next) => {
          setValue(next);
          setError('');
        }}
      />
      <button
        className="btn btn--quiet btn--block"
        disabled={busy}
        aria-describedby={error ? 'wishes-save-error' : undefined}
      >
        {t.wishStep.save}
      </button>
      <FieldError id="wishes-save-error" text={error} />
    </form>
  );
}

/**
 * Task 80b/80f: the example photos the client added when booking ("Pokaż, co chcesz"):
 * seen by the visit link, removable until the visit starts; deleted 90 days after it.
 */
function VisitPhotosByLink({
  endpoint,
  canRemove,
  timeZone,
}: {
  endpoint: string;
  canRemove: boolean;
  /** The salon's: dates read the American way in the USA. */
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const w = t.wishStep;
  const [photos, setPhotos] = useState<VisitPhotoList | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Task 776 (owner's rule: errors where the action is): a refused "Usuń" is said under that
   * photo, not as a box above all of them.
   */
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    api<VisitPhotoList>(`${endpoint}/photos`, { auth: false })
      .then(setPhotos)
      .catch(() => setPhotos(null));
  }, [endpoint]);

  if (!photos || photos.items.length === 0) return null;
  const alt = (i: number) => w.photoAlt.replace('{n}', String(i + 1));

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`${endpoint}/photos/${id}`, { method: 'DELETE', auth: false });
      setPhotos((list) =>
        list ? { ...list, items: list.items.filter((p) => p.id !== id) } : list,
      );
    } catch (err) {
      setError({ id, text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section" aria-labelledby="visit-photos-title">
      <h2 id="visit-photos-title">📷 {w.photosQ}</h2>
      <ul className="wish-photos">
        {photos.items.map((p, i) => (
          <li key={p.id} className="wish-photos__item">
            <img src={p.url} alt={alt(i)} />
            {canRemove ? (
              <button
                type="button"
                className="link-btn small"
                disabled={busy}
                aria-label={`${w.photosRemove}: ${alt(i)}`}
                aria-describedby={error?.id === p.id ? `visit-photo-${p.id}-error` : undefined}
                onClick={() => void remove(p.id)}
              >
                {w.photosRemove}
              </button>
            ) : null}
            <FieldError
              id={`visit-photo-${p.id}-error`}
              text={error?.id === p.id ? error.text : undefined}
            />
          </li>
        ))}
      </ul>
      {photos.deleteAfter ? (
        <p className="small muted">
          {w.photosKeptUntil.replace(
            '{date}',
            new Intl.DateTimeFormat(salonTag(locale, timeZone), { dateStyle: 'long' }).format(
              new Date(photos.deleteAfter),
            ),
          )}
        </p>
      ) : null}
    </section>
  );
}
