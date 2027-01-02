'use client';

import { MergeCards } from '@/components/MergeCards';

import { DRINK_ICON, hasWishes, MOOD_ICON, visitDrinkLabel } from '@/components/wishes/wishes';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { calendarErrorText, fill, useI18n } from '@/lib/i18n';
import {
  todayIn,
  toLocal,
  clockToMinutes,
  formatDay,
  formatPrice,
  minutesToClock,
  zonedToInstant,
  formatMoment,
} from '@/lib/time';
import type {
  AppointmentDetail,
  PaymentMethod,
  Staff,
  VisitCoupons,
  VisitPhotoList,
} from '@/lib/types';
import { useSession, useSalonTag, useClock } from '../Session';
import { ErrorBox, FieldError, Sheet, Spinner } from '../ui';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import { RebookOffer } from './RebookOffer';
import { salesTaxWords, taxedBill, taxLines } from '@/lib/sales-tax';
import { ProductSales } from '../products/ProductSales';
import { TipField } from './TipField';
import { VisitVouchers } from '../vouchers/VisitVouchers';
import { ShareMasterPicks } from '../shop/MasterPicks';
import { VisitToHand } from '../shop/VisitToHand';
import { formatPhone } from '@/lib/phone';

type Mode = 'view' | 'move' | 'cancel';

/** After this long from a visit's start, only the owner may cancel it. */
const CANCEL_LIMIT_MS = 12 * 60 * 60_000;

/** Task 695: the fields of the move and cancel forms that can show an error under them. */
type SheetField = 'moveDate' | 'moveTime' | 'moveOutside' | 'reason';

export function AppointmentSheet({
  id,
  base,
  staffList,
  onClose,
  onChanged,
  onBookAgain,
  initialCheckout = false,
}: {
  initialCheckout?: boolean;
  id: string;
  base: string;
  staffList: Staff[];
  onClose: () => void;
  onChanged: () => void;
  /** Task 223: a new visit for the same client, service and specialist. */
  onBookAgain?: (visit: AppointmentDetail) => void;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const clock = useClock();
  const session = useSession();
  const tz = session.location.timezone;
  const manager = session.role !== 'staff';
  const canOutside = manager || session.permissions.bookOutsideHours === true;

  const [a, setA] = useState<AppointmentDetail | null>(null);
  /** Task 80b: the client's example photos ("Pokaż, co chcesz"). */
  const [photos, setPhotos] = useState<VisitPhotoList | null>(null);
  const [useBonus, setUseBonus] = useState(false);
  const [checkout, setCheckout] = useState(initialCheckout);
  const [mode, setMode] = useState<Mode>('view');
  const [error, setError] = useState('');
  /**
   * Task 831 (owner's rule: errors where the action is): a refused action is said where it was
   * pressed — under the footer buttons, the payment method, the tip, the coupons, "Zapisz termin"
   * or "Odwołaj" — not in a box under the time at the top of the card.
   */
  const [actionError, setActionError] = useState<{ at: ActionAt; text: string } | null>(null);
  const errorAt = (at: ActionAt) => (actionError?.at === at ? actionError.text : '');
  // Task Q3 (screen D): a product handed over is a new sale — the sales list reloads.
  const [reservationKey, setReservationKey] = useState(0);
  const [salesKey, setSalesKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [move, setMove] = useState({ date: '', time: '', staffId: '', outside: false });
  const moveAttempt = useRef<{ request: string; key: string } | null>(null);
  const [askOutside, setAskOutside] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [reason, setReason] = useState('');
  const [cancelledBy, setCancelledBy] = useState<'salon' | 'customer'>('salon');
  /**
   * Task 695 (owner's rule: errors at the field): an empty date or time of "Nowy termin" and an
   * empty reason of "Odwołaj wizytę" are said under the field instead of the browser's bubble.
   */
  const [problem, setProblem] = useState<{ field: SheetField; text: string } | null>(null);
  /** Task 227: how the client paid, chosen before "Opłacono". */
  const [method, setMethod] = useState<PaymentMethod | null>(null);

  const load = useCallback(async () => {
    try {
      const [detail, pictures] = await Promise.all([
        api<AppointmentDetail>(`${base}/appointments/${id}`),
        api<VisitPhotoList>(`${base}/appointments/${id}/photos`).catch(() => null),
      ]);
      setA((previous) =>
        previous?.id === detail.id && previous.version > detail.version ? previous : detail,
      );
      setPhotos(pictures);
      setMove({ date: detail.date, time: detail.time, staffId: detail.staff.id, outside: false });
    } catch (err) {
      setError(calendarErrorText(t, err));
    }
  }, [base, id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (a?.paidAt) {
      setCheckout(false);
      setUseBonus(false);
      setMethod(null);
    }
  }, [a?.paidAt]);

  // The balance and the products or vouchers attached to an unpaid visit can change while its card is open.
  const quoteOpen = a?.status === 'completed' && !a.paidAt && mode === 'view';
  useEffect(() => {
    if (!quoteOpen) return;
    let active = true;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const detail = await api<AppointmentDetail>(`${base}/appointments/${id}`);
        if (active)
          setA((previous) => {
            if (previous?.id !== detail.id || previous.version > detail.version) return previous;
            if (previous.version < detail.version) return detail;
            return { ...previous, availableBonusGrosze: detail.availableBonusGrosze };
          });
      } catch {
        // The payment request checks the balance again and reports any error at the button.
      }
    };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [base, id, quoteOpen]);

  // Task 723: a field error that appears with the server's answer (e.g. the "outside working hours"
  // choice) gets the cursor once it is on the screen.
  useEffect(() => {
    if (problem?.field === 'moveOutside') document.getElementById('visit-moveOutside')?.focus();
  }, [problem]);

  async function run(action: () => Promise<unknown>, at: ActionAt, after: Mode = 'view') {
    setBusy(true);
    setError('');
    setActionError(null);
    setProblem((p) => (p?.field === 'moveOutside' || p?.field === 'moveTime' ? null : p));
    try {
      await action();
      if (at === 'payment') {
        setRefundReason('');
        setCheckout(false);
        setUseBonus(false);
      }
      onChanged();
      setMode(after);
      setAskOutside(false);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OUTSIDE_WORKING_HOURS') {
        // Task 723 (owner's rule: errors at the field): said under "Zapisz także poza godzinami
        // pracy" for those allowed to tick it, otherwise under the time — not as a line at the top.
        if (canOutside) setAskOutside(true);
        setProblem({
          field: canOutside ? 'moveOutside' : 'moveTime',
          text: calendarErrorText(t, err),
        });
        if (!canOutside) document.getElementById('visit-moveTime')?.focus();
        return;
      }
      if (err instanceof ApiError && ['VERSION_CONFLICT', 'LOYALTY_NOT_ENOUGH'].includes(err.code))
        await load();
      setActionError({ at, text: calendarErrorText(t, err) });
    } finally {
      setBusy(false);
    }
  }

  if (!a) {
    return (
      <Sheet title={t.appointment.title} onClose={onClose}>
        {error ? <ErrorBox>{error}</ErrorBox> : <Spinner />}
      </Sheet>
    );
  }

  const ownStaffId = staffList.find((staff) => staff.userId === session.me.user.id)?.id;
  const canChange =
    manager ||
    (a.staff.id === ownStaffId
      ? session.permissions.changeOwnAppointments === true
      : session.permissions.manageAllAppointments === true);
  /** A colleague's visit the person may only look at: no products, payments, photos or booking. */
  const lookOnly = !canChange && a.staff.id !== ownStaffId;

  const end = minutesToClock(clockToMinutes(a.time) + a.durationMinutes);
  /** Task 695: editing a field takes its error away; the props tie it to the error under it. */
  const clear = (field: SheetField) => {
    if (problem?.field === field) setProblem(null);
  };
  const invalid = (field: SheetField) => ({
    id: `visit-${field}`,
    'aria-invalid': problem?.field === field || undefined,
    'aria-describedby': problem?.field === field ? `visit-${field}-error` : undefined,
  });
  const fieldError = (field: SheetField) => (
    <FieldError
      id={`visit-${field}-error`}
      text={problem?.field === field ? problem.text : undefined}
    />
  );
  const money = (hundredths: number) => formatPrice(hundredths, session.location.currency, tag);
  const live = a.status === 'confirmed';
  const available = a.availableBonusGrosze ?? 0;
  const bill = taxedBill(a, checkout && useBonus ? available : 0);
  const taxes = bill ? taxLines(a, bill, tag, locale) : [];
  const backOnVoucher = bill?.returned ? (
    <>
      <dt>{salesTaxWords(locale).returned}</dt>
      <dd>{money(bill.returned)}</dd>
    </>
  ) : null;
  const started = Date.parse(a.start) <= Date.now();
  /** Owner decision 08.12.2026: 12 hours after the start only the owner may cancel (the API agrees). */
  const cancelLocked =
    session.role !== 'owner' && Date.parse(a.start) + CANCEL_LIMIT_MS <= Date.now();

  const coupons =
    canChange &&
    a.customer &&
    !a.paidAt &&
    (a.status === 'confirmed' || a.status === 'completed') ? (
      <>
        <CouponsBox
          key={a.version}
          url={`${base}/appointments/${a.id}/coupons`}
          version={a.version}
          busy={busy}
          money={money}
          onAction={(action) => void run(action, 'coupons')}
        />
        <FieldError id="visit-coupons-error" text={errorAt('coupons')} />
      </>
    ) : null;
  const needsReason = a.paidAt && toLocal(a.start, tz).date.slice(0, 7) < todayIn(tz).slice(0, 7);
  const footer =
    mode === 'view' && canChange && live ? (
      <>
        {a.awaitingApproval ? (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  api(`${base}/appointments/${a.id}/approve`, {
                    method: 'POST',
                    body: { version: a.version },
                  }),
                'footer',
              )
            }
          >
            {t.appointment.approve}
          </button>
        ) : null}
        {started ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    api(`${base}/appointments/${a.id}/status`, {
                      method: 'POST',
                      body: { version: a.version, status: 'completed' },
                    }),
                  'footer',
                )
              }
            >
              {t.appointment.markCame}
            </button>
            <button
              type="button"
              className="btn btn--quiet"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    api(`${base}/appointments/${a.id}/status`, {
                      method: 'POST',
                      body: { version: a.version, status: 'no_show' },
                    }),
                  'footer',
                )
              }
            >
              {t.appointment.markNoShow}
            </button>
          </>
        ) : null}
        <button type="button" className="btn btn--quiet" onClick={() => setMode('move')}>
          {t.appointment.reschedule}
        </button>
        {cancelLocked ? (
          <span className="muted small" data-testid="cancel-owner-only">
            {t.appointment.cancelOwnerOnly}
          </span>
        ) : (
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => {
              setCancelledBy('salon');
              setMode('cancel');
            }}
          >
            {t.appointment.cancelVisit}
          </button>
        )}
        <FieldError id="visit-footer-error" text={errorAt('footer')} />
      </>
    ) : mode === 'view' && canChange && a.status === 'completed' ? (
      // Confirm the remaining tender and any bonus contribution together.
      <>
        {needsReason ? (
          <label className="field">
            <span>{t.calendar.tillMoveNote}</span>
            <input
              required
              maxLength={300}
              value={refundReason}
              disabled={busy}
              onChange={(e) => setRefundReason(e.target.value)}
            />
          </label>
        ) : null}
        <button
          type="button"
          className={a.paidAt ? 'btn btn--quiet' : 'btn'}
          disabled={busy || (!!needsReason && !refundReason.trim())}
          onClick={() =>
            void run(
              () =>
                api(`${base}/appointments/${a.id}/payment`, {
                  method: 'POST',
                  body: a.paidAt
                    ? {
                        version: a.version,
                        paid: false,
                        ...(needsReason && { reason: refundReason.trim() }),
                      }
                    : {
                        version: a.version,
                        paid: true,
                        ...(method ? { method } : {}),
                        ...(checkout && useBonus && a.availableBonusGrosze
                          ? { bonusGrosze: a.availableBonusGrosze }
                          : {}),
                        ...(bill ? { dueGrosze: bill.due } : {}),
                      },
                }),
              'payment',
            )
          }
        >
          {a.paidAt
            ? t.appointment.unmarkPaid
            : checkout
              ? t.daySummary.paid
              : t.appointment.markPaid}
        </button>
        {!checkout && !a.paidAt && (a.availableBonusGrosze ?? 0) > 0 ? (
          <button
            type="button"
            className="btn btn--quiet"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  api(`${base}/appointments/${a.id}/payment`, {
                    method: 'POST',
                    body: {
                      version: a.version,
                      paid: true,
                      method,
                      bonusGrosze: a.availableBonusGrosze,
                      ...(bill ? { dueGrosze: taxedBill(a, available)!.due } : {}),
                    },
                  }),
                'payment',
              )
            }
          >
            {fill(t.loyalty.payBonus, { amount: money(a.availableBonusGrosze!) })}
          </button>
        ) : null}
        <FieldError id="visit-footer-error" text={errorAt('payment')} />
      </>
    ) : undefined;

  return (
    <Sheet
      title={checkout ? t.daySummary.checkout : t.appointment.title}
      onClose={onClose}
      footer={footer}
    >
      {mode === 'view' &&
        canChange &&
        !checkout &&
        !a.paidAt &&
        (a.status === 'completed' || (started && live && !a.awaitingApproval)) && (
          <button type="button" className="btn" onClick={() => setCheckout(true)}>
            {t.daySummary.checkout}
          </button>
        )}
      {checkout && (
        <>
          <strong>{a.service.name}</strong>
          {a.priceGrosze !== null && <span>{money(a.priceGrosze - (a.discountGrosze ?? 0))}</span>}
          {coupons}
          {bill ? (
            <dl className="kv" data-testid="checkout-tax">
              {bill.products > 0 ? (
                <>
                  <dt>{t.products.title}</dt>
                  <dd>{money(bill.products)}</dd>
                </>
              ) : null}
              {taxes.map(([label, cents]) => (
                <Fragment key={label}>
                  <dt>{label}</dt>
                  <dd>{money(cents)}</dd>
                </Fragment>
              ))}
              {backOnVoucher}
              <dt>{t.appointment.toPay}</dt>
              <dd>
                <strong>{money(bill.due)}</strong>
              </dd>
            </dl>
          ) : null}
          {(a.availableBonusGrosze ?? 0) > 0 && (
            <label className="check">
              <input
                type="checkbox"
                checked={useBonus}
                disabled={busy}
                onChange={(event) => setUseBonus(event.target.checked)}
              />
              {fill(t.loyalty.payBonus, {
                amount: money(a.availableBonusGrosze!),
              })}
            </label>
          )}
        </>
      )}

      <div className="chips">
        <span className="chip">{t.appointment.status[a.status]}</span>
        {a.clientConfirmedAt && a.status === 'confirmed' ? (
          <span className="chip chip--ready">✓ {t.reminders.confirmed}</span>
        ) : null}
        {a.awaitingApproval ? (
          <span className="chip chip--ready">⏳ {t.appointment.awaitingApproval}</span>
        ) : null}
        {a.owedGrosze && !a.paidAt ? (
          <span className="chip chip--ready" data-testid="owed-chip">
            {fill(t.appointment.owedNotice, { sum: money(a.owedGrosze) })}
          </span>
        ) : null}
        {a.paidAt ? (
          <span className="chip" data-testid="paid-chip">
            ✓ {t.appointment.paid}
            {a.paymentMethod ? ` · ${t.appointment.paymentMethods[a.paymentMethod]}` : ''}
          </span>
        ) : null}
        <span className="chip">
          {a.source === 'online' ? t.appointment.online : t.appointment.manual}
        </span>
        {a.firstVisit ? <span className="chip">{t.appointment.firstVisit}</span> : null}
        {a.customer?.birthdayToday ? (
          <span className="chip">🎂 {t.appointment.birthdayToday}</span>
        ) : null}
        {a.staffChosenByClient ? (
          <span className="chip">{t.appointment.chosenByClient}</span>
        ) : null}
      </div>

      <div>
        <div className="display" style={{ fontSize: '1.6rem' }}>
          {clock(a.time)}–{clock(end)}
        </div>
        <div className="muted">{formatDay(a.date, tag)}</div>
      </div>

      <ErrorBox>{error}</ErrorBox>
      {/* AU-C8: «Wyślij propozycję nowego terminu» (only when the salon switched it on). */}
      {mode === 'view' && !lookOnly && a.status === 'no_show' ? (
        <RebookOffer base={base} appointmentId={a.id} />
      ) : null}
      {mode === 'view' && canChange && a.awaitingApproval ? (
        <p className="small muted">{t.appointment.approveHint}</p>
      ) : null}
      {mode === 'view' && canChange && a.status === 'completed' && !a.paidAt ? (
        <p className="small muted">{t.appointment.paidHint}</p>
      ) : null}
      {mode === 'view' && canChange && a.status === 'completed' ? (
        // Before "Opłacono" the choice waits here; on a paid visit a tap changes it at once.
        <>
          <PaymentMethodPicker
            value={a.paidAt ? a.paymentMethod : method}
            disabled={busy}
            onChange={(next) =>
              a.paidAt
                ? void run(
                    () =>
                      api(`${base}/appointments/${a.id}/payment`, {
                        method: 'POST',
                        body: { version: a.version, paid: true, method: next },
                      }),
                    'method',
                  )
                : setMethod(next)
            }
          />
          <FieldError id="visit-method-error" text={errorAt('method')} />
        </>
      ) : null}
      {mode === 'view' && canChange && a.status === 'completed' ? (
        <>
          <TipField
            key={a.id}
            value={a.tipGrosze}
            currency={session.location.currency}
            disabled={busy}
            onSave={(tipGrosze) =>
              void run(
                () =>
                  api(`${base}/appointments/${a.id}/tip`, {
                    method: 'PUT',
                    body: { version: a.version, tipGrosze },
                  }),
                'tip',
              )
            }
          />
          <FieldError id="visit-tip-error" text={errorAt('tip')} />
        </>
      ) : a.tipGrosze > 0 ? (
        <p className="small" data-testid="tip-note">
          {t.appointment.tip}: {money(a.tipGrosze)}
        </p>
      ) : null}
      {mode === 'view' &&
      !lookOnly &&
      !checkout &&
      (a.status === 'confirmed' || a.status === 'completed') ? (
        // Task Q3 (screen D): products the client put aside for this visit.
        <VisitToHand
          key={`reservations-${reservationKey}`}
          base={base}
          appointmentId={a.id}
          currency={session.location.currency}
          canChange={canChange}
          completed={a.status === 'completed'}
          onHanded={() => {
            setSalesKey((k) => k + 1);
            void load();
          }}
        />
      ) : null}
      {mode === 'view' &&
      !checkout &&
      a.status === 'completed' &&
      canChange &&
      a.staff.id === ownStaffId ? (
        <ShareMasterPicks
          key={a.id}
          url={base + '/appointments/' + a.id + '/picks'}
          currency={session.location.currency}
        />
      ) : null}
      {mode === 'view' &&
      !lookOnly &&
      (a.status === 'completed' || (canChange && a.status === 'confirmed')) ? (
        // Task 395: products the client bought at the visit.
        <ProductSales
          onRemoved={() => setReservationKey((k) => k + 1)}
          completed={a.status === 'completed'}
          key={salesKey}
          base={base}
          appointmentId={a.id}
          currency={session.location.currency}
          canChange={canChange}
          onSold={() => void load()}
        />
      ) : null}
      {mode === 'view' && !lookOnly && a.status === 'completed' ? (
        // Task 541: the client pays the visit (or a part) with a gift voucher.
        <VisitVouchers
          base={base}
          appointmentId={a.id}
          currency={session.location.currency}
          toPayGrosze={
            bill
              ? bill.bill
              : a.priceGrosze === null
                ? null
                : a.priceGrosze - (a.discountGrosze ?? 0)
          }
          serviceName={a.service.name}
          canPay={canChange}
          onPaid={() => void load()}
        />
      ) : null}

      {mode === 'view' && !checkout ? (
        <>
          {hasWishes(a.wishes) ? (
            <section className="wishes-card" aria-label={t.wishes.title}>
              <div className="wishes-card__icons">
                {a.wishes.mood ? (
                  <span title={t.wishes.mood[a.wishes.mood]}>
                    {MOOD_ICON[a.wishes.mood]} {t.wishes.mood[a.wishes.mood]}
                  </span>
                ) : null}
                {a.wishes.drinkName ? (
                  <span>
                    {a.wishes.drinkPhotoUrl ? (
                      <img src={a.wishes.drinkPhotoUrl} width={32} height={32} alt="" />
                    ) : (
                      '☕'
                    )}{' '}
                    {visitDrinkLabel(a.wishes, t.wishes.drink)}
                  </span>
                ) : a.wishes.drink ? (
                  <span title={t.wishes.drink[a.wishes.drink]}>
                    {DRINK_ICON[a.wishes.drink]} {t.wishes.drink[a.wishes.drink]}
                  </span>
                ) : null}
              </div>
              {a.wishes.note ? <p className="wishes-card__note">✍️ {a.wishes.note}</p> : null}
            </section>
          ) : null}
          {photos && photos.items.length > 0 ? (
            <section className="wishes-card" aria-label={t.wishes.photosTitle}>
              <div className="wishes-card__icons">📷 {t.wishes.photosTitle}</div>
              <div className="wish-photos">
                {photos.items.map((p, i) => (
                  <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                    <img
                      src={p.url}
                      alt={t.wishes.photoAlt.replace('{n}', String(i + 1))}
                      loading="lazy"
                    />
                  </a>
                ))}
              </div>
              {photos.deleteAfter ? (
                <p className="small muted" style={{ margin: '6px 0 0' }}>
                  {t.wishes.photosDeleted.replace(
                    '{date}',
                    new Intl.DateTimeFormat(tag, { dateStyle: 'long', timeZone: tz }).format(
                      new Date(photos.deleteAfter),
                    ),
                  )}
                </p>
              ) : null}
            </section>
          ) : null}
          {manager && !lookOnly && a.customer?.phone && !busy && mode === 'view' ? (
            <MergeCards
              key={session.orgId + a.customer.id}
              id={a.customer.id}
              onMerged={() => {
                onChanged();
                void load();
              }}
            />
          ) : null}
          <dl className="kv">
            <dt>{t.appointment.client}</dt>
            <dd>
              {a.customer?.name ?? '—'}
              {a.customer?.phone ? (
                <div className="row" style={{ marginTop: 8 }}>
                  <a className="btn btn--quiet btn--small" href={`tel:${a.customer.phone}`}>
                    {t.appointment.call} {formatPhone(a.customer.phone)}
                  </a>
                  <a className="btn btn--quiet btn--small" href={`sms:${a.customer.phone}`}>
                    {t.appointment.sms}
                  </a>
                </div>
              ) : a.customer && session.permissions.viewClientContacts === false ? (
                // A walk-in without a phone is not a missing permission.
                <div className="small muted">{t.appointment.contactsHidden}</div>
              ) : null}
              {a.customer?.email ? <div className="small">{a.customer.email}</div> : null}
              {onBookAgain &&
              !lookOnly &&
              a.customer &&
              a.status !== 'held' &&
              a.status !== 'expired' ? (
                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn--quiet btn--small"
                    onClick={() => onBookAgain(a)}
                  >
                    {t.appointment.bookAgain}
                  </button>
                </div>
              ) : null}
            </dd>
            <dt>{t.appointment.service}</dt>
            <dd>
              {a.service.name}
              <span className="muted">
                {' '}
                · {a.durationMinutes} {t.common.minutes}
              </span>
            </dd>
            <dt>{t.appointment.staff}</dt>
            <dd>{a.staff.displayName}</dd>
            {a.priceGrosze !== null ? (
              <>
                <dt>{t.appointment.price}</dt>
                <dd>{money(a.priceGrosze)}</dd>
              </>
            ) : null}
            {a.coupons.map((c) => (
              <Fragment key={c.id}>
                <dt>{t.appointment.couponUsed}</dt>
                <dd>
                  {c.name} <span className="muted small">{c.code}</span>
                </dd>
              </Fragment>
            ))}
            {a.tierDiscount ? (
              <>
                <dt>{t.appointment.tierUsed}</dt>
                <dd>
                  {a.tierDiscount.name} · −{a.tierDiscount.discountPercent}%
                </dd>
              </>
            ) : null}
            {a.priceGrosze !== null && a.discountGrosze ? (
              <>
                <dt>{t.appointment.discount}</dt>
                <dd>−{money(a.discountGrosze)}</dd>
                <dt>{t.appointment.toPay}</dt>
                <dd>
                  <strong>{money(a.priceGrosze - a.discountGrosze)}</strong>
                </dd>
              </>
            ) : null}
            {bill && taxes.length > 0 && a.status === 'completed' ? (
              <>
                {bill.products > 0 ? (
                  <>
                    <dt>{t.products.title}</dt>
                    <dd>{money(bill.products)}</dd>
                  </>
                ) : null}
                {taxes.map(([label, cents]) => (
                  <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd>{money(cents)}</dd>
                  </Fragment>
                ))}
                <dt>{salesTaxWords(locale).total}</dt>
                <dd>
                  <strong data-testid="visit-total">{money(bill.bill)}</strong>
                </dd>
              </>
            ) : null}
            {backOnVoucher}
            {a.note ? (
              <>
                <dt>{t.appointment.note}</dt>
                <dd>{a.note}</dd>
              </>
            ) : null}
            {a.cancelReason ? (
              <>
                <dt>{t.appointment.cancelReason}</dt>
                <dd>{a.cancelReason}</dd>
              </>
            ) : null}
          </dl>
          {coupons}
          {a.history.length ? (
            <div className="stack" style={{ gap: 8 }}>
              <h3>{t.appointment.history}</h3>
              <ul className="history">
                {a.history.map((h, i) => (
                  <li key={i}>
                    <span>
                      {(t.appointment.events as Record<string, string>)[h.type] ?? h.type}
                    </span>
                    <span className="muted">
                      {formatMoment(h.at, tz, tag, { day: 'numeric', month: 'short' })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}

      {mode === 'move' ? (
        <form
          noValidate
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            const missing: SheetField | null = !move.date
              ? 'moveDate'
              : !move.time
                ? 'moveTime'
                : null;
            if (missing) {
              setProblem({ field: missing, text: t.onboarding.fieldRequired });
              document.getElementById(`visit-${missing}`)?.focus();
              return;
            }
            const minute = clockToMinutes(move.time);
            const start = new Date(zonedToInstant(move.date, minute, tz)).toISOString();
            const url = `${base}/appointments/${a.id}/reschedule`;
            const body = {
              version: a.version,
              start,
              staffId: move.staffId,
              allowOutsideHours: move.outside,
            };
            // A lost response leaves the outcome unknown. Retry the same request with its key.
            const request = JSON.stringify([url, body]);
            if (moveAttempt.current?.request !== request) {
              moveAttempt.current = { request, key: newIdempotencyKey() };
            }
            const { key } = moveAttempt.current;
            void run(async () => {
              await api(url, { method: 'POST', idempotencyKey: key, body });
              moveAttempt.current = null;
            }, 'move');
          }}
        >
          <h3>{t.appointment.newTime}</h3>
          <div className="row">
            <label className="field">
              <span>{t.appointment.date}</span>
              <input
                type="date"
                required
                value={move.date}
                {...invalid('moveDate')}
                onChange={(e) => {
                  setMove({ ...move, date: e.target.value });
                  clear('moveDate');
                }}
              />
              {fieldError('moveDate')}
            </label>
            <label className="field">
              <span>{t.appointment.time}</span>
              <input
                type="time"
                step={300}
                required
                value={move.time}
                {...invalid('moveTime')}
                onChange={(e) => {
                  setMove({ ...move, time: e.target.value });
                  clear('moveTime');
                }}
              />
              {fieldError('moveTime')}
            </label>
          </div>
          {manager || session.permissions.manageAllAppointments === true ? (
            <label className="field">
              <span>{t.appointment.staff}</span>
              <select
                value={move.staffId}
                onChange={(e) => setMove({ ...move, staffId: e.target.value })}
              >
                {staffList
                  .filter((s) => s.active && s.serviceIds.includes(a.service.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          {askOutside ? (
            <div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={move.outside}
                  {...invalid('moveOutside')}
                  onChange={(e) => {
                    setMove({ ...move, outside: e.target.checked });
                    clear('moveOutside');
                  }}
                />
                <span>{t.appointment.outsideHours}</span>
              </label>
              {fieldError('moveOutside')}
            </div>
          ) : null}
          <div className="row">
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => {
                setMode('view');
                setProblem(null);
              }}
            >
              {t.common.back}
            </button>
            <button
              className="btn"
              disabled={busy}
              aria-describedby={errorAt('move') ? 'visit-move-error' : undefined}
            >
              {t.appointment.saveMove}
            </button>
          </div>
          <FieldError id="visit-move-error" text={errorAt('move')} />
        </form>
      ) : null}

      {mode === 'cancel' ? (
        <form
          noValidate
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) {
              setProblem({ field: 'reason', text: t.onboarding.fieldRequired });
              document.getElementById('visit-reason')?.focus();
              return;
            }
            void run(
              () =>
                api(`${base}/appointments/${a.id}/cancel`, {
                  method: 'POST',
                  body: { version: a.version, reason, cancelledBy },
                }),
              'cancel',
            );
          }}
        >
          <fieldset disabled={busy}>
            <legend>{t.appointment.cancelledBy}</legend>
            <div className="row">
              {(['salon', 'customer'] as const).map((by) => (
                <label key={by}>
                  <input
                    type="radio"
                    name="cancelledBy"
                    checked={cancelledBy === by}
                    onChange={() => setCancelledBy(by)}
                  />
                  {by === 'salon' ? t.appointment.bySalon : t.appointment.client}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="field">
            <span>{t.appointment.cancelReason}</span>
            <textarea
              required
              value={reason}
              {...invalid('reason')}
              onChange={(e) => {
                setReason(e.target.value);
                clear('reason');
              }}
            />
            {fieldError('reason')}
          </label>
          <div className="row">
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => {
                setMode('view');
                setProblem(null);
              }}
            >
              {t.common.back}
            </button>
            <button
              className="btn btn--danger"
              disabled={busy}
              aria-describedby={errorAt('cancel') ? 'visit-cancel-error' : undefined}
            >
              {t.appointment.confirmCancel}
            </button>
          </div>
          <FieldError id="visit-cancel-error" text={errorAt('cancel')} />
        </form>
      ) : null}
    </Sheet>
  );
}

/** Where a refused action of the visit card is said (task 831). */
type ActionAt = 'payment' | 'footer' | 'method' | 'tip' | 'coupons' | 'move' | 'cancel';

/**
 * The client's loyalty coupons on an unpaid visit (task 10d): what is used, and the client's
 * other coupons with what each would take off — or why the salon's rules do not allow it.
 * Reloaded whenever the visit changes (its version is the key).
 */
function CouponsBox({
  url,
  version,
  busy,
  money,
  onAction,
}: {
  url: string;
  version: number;
  busy: boolean;
  money: (hundredths: number) => string;
  onAction: (action: () => Promise<unknown>) => void;
}) {
  const { t } = useI18n();
  const [coupons, setCoupons] = useState<VisitCoupons | null>(null);

  useEffect(() => {
    let live = true;
    api<VisitCoupons>(url)
      .then((data) => {
        if (live) setCoupons(data);
      })
      // Without the list the visit still works; coupons simply are not offered.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [url]);

  if (
    !coupons ||
    (!coupons.tier && coupons.applied.length === 0 && coupons.available.length === 0)
  ) {
    return null;
  }
  // The client's tier discount (task 10e) is used and taken off like a coupon.
  const tierUrl = url.replace(/\/coupons$/, '/tier-discount');
  const tier = coupons.tier;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3>{t.appointment.coupons}</h3>
      <p className="small muted">{t.appointment.couponsHint}</p>
      <ul className="history" aria-label={t.appointment.coupons}>
        {tier ? (
          <li className="tier-discount">
            <span>
              {tier.applied ? '✓ ' : ''}
              {t.appointment.tier}: <strong>{tier.name}</strong> · −{tier.discountPercent}%
              {tier.applied && tier.discountGrosze !== null ? (
                <> · −{money(tier.discountGrosze)}</>
              ) : null}
              {tier.problem ? (
                <span className="muted small"> · {t.appointment.couponProblem[tier.problem]}</span>
              ) : null}
            </span>
            {tier.applied ? (
              <button
                type="button"
                className="btn btn--quiet btn--small"
                disabled={busy}
                onClick={() =>
                  onAction(() => api(`${tierUrl}/remove`, { method: 'POST', body: { version } }))
                }
              >
                {t.appointment.couponRemove}
              </button>
            ) : tier.problem ? null : (
              <button
                type="button"
                className="btn btn--small"
                disabled={busy}
                onClick={() => onAction(() => api(tierUrl, { method: 'POST', body: { version } }))}
              >
                {t.appointment.couponUse}
                {tier.discountGrosze !== null ? ` −${money(tier.discountGrosze)}` : ''}
              </button>
            )}
          </li>
        ) : null}
        {coupons.applied.map((c) => (
          <li key={c.id}>
            <span>
              ✓ {c.name} <span className="muted small">{c.code}</span>
              {c.discountGrosze !== null ? <> · −{money(c.discountGrosze)}</> : null}
            </span>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={busy}
              onClick={() =>
                onAction(() => api(`${url}/${c.id}/remove`, { method: 'POST', body: { version } }))
              }
            >
              {t.appointment.couponRemove}
            </button>
          </li>
        ))}
        {coupons.available.map((c) => (
          <li key={c.id}>
            <span>
              {c.name} <span className="muted small">{c.code}</span>
              {c.problem ? (
                <span className="muted small"> · {t.appointment.couponProblem[c.problem]}</span>
              ) : null}
            </span>
            {c.problem ? null : (
              <button
                type="button"
                className="btn btn--small"
                disabled={busy}
                onClick={() =>
                  onAction(() => api(url, { method: 'POST', body: { version, couponId: c.id } }))
                }
              >
                {t.appointment.couponUse}
                {c.discountGrosze !== null ? ` −${money(c.discountGrosze)}` : ''}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
