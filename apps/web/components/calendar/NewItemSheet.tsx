'use client';

import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { calendarErrorText, useI18n } from '@/lib/i18n';
import { salesTaxWords, taxLines } from '@/lib/sales-tax';
import { useCalendarRetry, useSubmitLock } from '@/lib/submit-lock';
import {
  clockToMinutes,
  formatPrice,
  isLocalTime,
  minutesToClock,
  zonedToInstant,
} from '@/lib/time';
import type { Customer, PaymentMethod, Service, Staff, VisitPriceQuote } from '@/lib/types';
import { dialForTimeZone, normalizePhone, formatPhone } from '@/lib/phone';
import { EMAIL_SHAPE, PHONE_SHAPE } from '@/lib/contact-check';
import { PhoneField } from '../PhoneField';
import { useSession, useSalonTag } from '../Session';
import { FieldError, Sheet } from '../ui';
import { ReservationSheet } from './BlockSheet';
import { PaymentMethodPicker } from './PaymentMethodPicker';

/**
 * Task 672: the fields of a new visit or a blocked time that can show an error under them;
 * task 694 added the ones the browser used to check with its bubble.
 */
type ItemField = 'service' | 'staff' | 'date' | 'time' | 'name' | 'phone' | 'email' | 'outside';

/** Which new-client field the server's answer is about; null when it is about something else. */
function itemFieldOf(err: unknown): 'name' | 'phone' | 'email' | null {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return null;
  if (!Array.isArray(err.details)) return null;
  const paths = (err.details as { path?: string }[]).map((d) => d.path);
  const fields = ['name', 'phone', 'email'] as const;
  return fields.find((f) => paths.includes(`customer.${f}`)) ?? null;
}

/** The client a new visit is for, when it is known in advance ("Umów ponownie", task 223). */
export type DraftCustomer = Pick<Customer, 'id' | 'name' | 'phone'>;

export interface NewItemDraft {
  kind: 'appointment' | 'block';
  staffId: string | null;
  date: string;
  minute: number;
  durationMinutes?: number;
  serviceId?: string;
  customer?: DraftCustomer;
}

export function NewItemSheet({
  draft,
  base,
  services,
  staffList,
  onClose,
  onCreated,
}: {
  draft: NewItemDraft;
  base: string;
  services: Service[];
  staffList: Staff[];
  onClose: () => void;
  onCreated: (date: string, reserved?: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const session = useSession();
  const tz = session.location.timezone;
  const manager = session.role !== 'staff';
  const canBlock = manager || session.permissions.frontDesk || session.permissions.blockOwnTime;
  const canOutside = manager || session.permissions.bookOutsideHours === true;
  // Owners, managers and reception look clients up in the salon's list.
  const canSearchClients = manager || session.permissions.frontDesk === true;

  const [kind, setKind] = useState(draft.kind === 'block' && canBlock ? 'block' : 'appointment');
  const activeServices = services.filter((s) => s.active);
  const [serviceId, setServiceId] = useState(draft.serviceId ?? '');
  const [staffId, setStaffId] = useState(draft.staffId ?? '');
  const [date, setDate] = useState(draft.date);
  const [time, setTime] = useState(minutesToClock(draft.minute));
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Customer[]>([]);
  const [searchError, setSearchError] = useState('');
  const [customer, setCustomer] = useState<DraftCustomer | null>(draft.customer ?? null);
  const dial = dialForTimeZone(session.location.timezone);
  const [fresh, setFresh] = useState({ name: '', phone: `+${dial} `, email: '' });
  const [outside, setOutside] = useState(false);
  const [askOutside, setAskOutside] = useState(false);
  const [skipConfirmation, setSkipConfirmation] = useState(false);
  const [paidNow, setPaidNow] = useState(false);
  /** Task 227: how the walk-in paid (optional). */
  const [paidWith, setPaidWith] = useState<PaymentMethod | null>(null);
  const [error, setError] = useState('');
  /**
   * Task 672 (owner's rule: errors at the field): "Do" before "Od", a blank name, a wrong phone or
   * e-mail are said under their own field, which gets the cursor; editing it takes the error away.
   */
  const [problem, setProblem] = useState<{ field: ItemField; text: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { busy, lock, unlock } = useSubmitLock();

  useEffect(() => {
    if (!problem) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem]);
  const { key, checkDay, failed } = useCalendarRetry();

  const bookableStaff = staffList.filter(
    (s) =>
      s.active &&
      (manager ||
        (s.userId === session.me.user.id
          ? session.permissions.createOwnAppointments
          : session.permissions.manageAllAppointments)),
  );
  const staffForService = bookableStaff.filter(
    (s) => !serviceId || s.serviceIds.includes(serviceId),
  );
  useEffect(() => {
    setFound([]);
    setSearchError('');
    if (!canSearchClients || search.trim().length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      api<Customer[]>(`/v1/organizations/${session.orgId}/customers`, {
        query: { search: search.trim(), limit: 8 },
      })
        .then((matches) => {
          if (active) setFound(matches);
        })
        .catch((err: unknown) => {
          if (active) setSearchError(calendarErrorText(t, err));
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, canSearchClients, session.orgId, t]);

  // A time that has passed: a walk-in entered afterwards, saved straight away as "came".
  const startMs = date && time ? zonedToInstant(date, clockToMinutes(time), tz) : NaN;
  // Only choosing a time can turn a scheduled visit into a walk-in.
  const [chosenAt, setChosenAt] = useState(Date.now);
  const inPast = startMs < chosenAt;

  // In the USA the client pays the sales tax too: the sum is shown before it is written down.
  const priceQuery =
    session.location.country === 'US' &&
    inPast &&
    paidNow &&
    serviceId &&
    staffId &&
    isLocalTime(startMs, date, clockToMinutes(time), tz)
      ? new URLSearchParams({
          serviceId,
          staffId,
          start: new Date(startMs).toISOString(),
        }).toString()
      : null;
  const [answer, setAnswer] = useState<{
    query: string;
    price?: VisitPriceQuote;
    error?: string;
  }>();
  const [priceAttempt, setPriceAttempt] = useState(0);
  useEffect(() => {
    if (!priceQuery) return;
    let active = true;
    setAnswer(undefined);
    api<VisitPriceQuote>(`${base}/appointments/price?${priceQuery}`)
      .then((price) => active && setAnswer({ query: priceQuery, price }))
      .catch(
        (err: unknown) =>
          active && setAnswer({ query: priceQuery, error: calendarErrorText(t, err) }),
      );
    return () => {
      active = false;
    };
  }, [base, priceQuery, priceAttempt, t]);
  const quote = priceQuery && answer?.query === priceQuery ? answer : undefined;
  const quoted = quote?.price;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setProblem(null);
    const found = localProblem();
    if (found) {
      setProblem(found);
      return;
    }
    if ((priceQuery && !quoted) || !lock()) return;
    const start = new Date(startMs).toISOString();
    try {
      await api(`${base}/appointments`, {
        method: 'POST',
        idempotencyKey: key,
        body: {
          serviceId,
          durationMinutes: draft.durationMinutes,
          staffId,
          start,
          ...(customer
            ? { customerId: customer.id }
            : {
                customer: {
                  name: fresh.name,
                  phone: normalizePhone(fresh.phone, dial),
                  ...(fresh.email ? { email: fresh.email } : {}),
                  locale,
                },
              }),
          note: note || undefined,
          ...(inPast
            ? {
                alreadyHappened: true,
                paid: paidNow,
                ...(paidNow && paidWith ? { paymentMethod: paidWith } : {}),
                ...(quoted ? { dueGrosze: quoted.dueGrosze } : {}),
              }
            : { allowOutsideHours: outside, ...(skipConfirmation && { skipConfirmation }) }),
        },
      });
      onCreated(date);
    } catch (err) {
      if (failed(err, date)) {
        unlock();
        return;
      }
      if (err instanceof ApiError && err.code === 'OUTSIDE_WORKING_HOURS') {
        // Task 723 (owner's rule: errors at the field): said under "Zapisz także poza godzinami
        // pracy" for those allowed to tick it, otherwise under the time — not as a line at the top.
        const tick = canOutside && !inPast;
        if (tick) setAskOutside(true);
        setProblem({ field: tick ? 'outside' : 'time', text: calendarErrorText(t, err) });
        unlock();
        return;
      }
      // The price or the tax has changed since it was shown.
      if (quoted && err instanceof ApiError && err.code === 'VERSION_CONFLICT')
        setPriceAttempt((n) => n + 1);
      const field = !customer ? itemFieldOf(err) : null;
      const text: Record<'name' | 'phone' | 'email', string> = {
        name: t.onboarding.fieldRequired,
        phone: t.booking.phoneInvalid,
        email: t.booking.emailInvalid,
      };
      if (field) setProblem({ field, text: text[field] });
      else setError(calendarErrorText(t, err));
      unlock();
    }
  }

  /**
   * Task 694 (owner's rule: errors at the field): the form has no browser checks (they showed a
   * bubble), so the first empty or wrong field, in the order of the form, is said under it.
   */
  function localProblem(): { field: ItemField; text: string } | null {
    const required = t.onboarding.fieldRequired;
    if (!serviceId) return { field: 'service', text: required };
    if (!staffId) return { field: 'staff', text: required };
    if (!date) return { field: 'date', text: required };
    if (!time) return { field: 'time', text: required };
    if (!isLocalTime(startMs, date, clockToMinutes(time), tz))
      return { field: 'time', text: t.errors.missingHour };
    if (!inPast && startMs < Date.now()) return { field: 'time', text: t.errors.IN_THE_PAST };
    if (customer) return null;
    if (!fresh.name.trim()) return { field: 'name', text: required };
    if (!PHONE_SHAPE.test(normalizePhone(fresh.phone, dial).replace(/[\s()-]/g, ''))) {
      return { field: 'phone', text: t.booking.phoneInvalid };
    }
    if (fresh.email.trim() && !EMAIL_SHAPE.test(fresh.email.trim())) {
      return { field: 'email', text: t.booking.emailInvalid };
    }
    return null;
  }

  /** Editing a field takes its error away. */
  const clear = (field: ItemField) => {
    setError('');
    if (problem?.field === field) setProblem(null);
  };
  const invalid = (field: ItemField) => ({
    'aria-invalid': problem?.field === field || undefined,
    'aria-describedby': problem?.field === field ? `new-item-${field}-error` : undefined,
  });
  const fieldError = (field: ItemField) => (
    <FieldError
      id={`new-item-${field}-error`}
      text={problem?.field === field ? problem.text : undefined}
    />
  );

  const money = (hundredths: number) => formatPrice(hundredths, session.location.currency, tag);

  const tabs =
    canBlock && (manager || bookableStaff.length) ? (
      <div className="tabs" role="group">
        <button
          type="button"
          aria-pressed={kind === 'appointment'}
          onClick={() => setKind('appointment')}
        >
          {t.calendar.newAppointment}
        </button>
        <button type="button" aria-pressed={kind === 'block'} onClick={() => setKind('block')}>
          {t.calendar.blockTime}
        </button>
      </div>
    ) : null;
  if (kind === 'block')
    return (
      <ReservationSheet
        base={base}
        staffList={staffList}
        draft={draft}
        onClose={onClose}
        onSaved={(day) => onCreated(day, true)}
        onCheckCalendar={onCreated}
      >
        {tabs}
      </ReservationSheet>
    );
  if (checkDay)
    return (
      <Sheet title={t.calendar.newAppointment} onClose={onClose}>
        <div className="stack">
          <p role="alert">{t.errors.checkCalendar}</p>
          <button type="button" className="btn" onClick={() => onCreated(checkDay)}>
            {t.nav.calendar}
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet title={t.calendar.newAppointment} onClose={onClose}>
      {tabs}
      <form noValidate className="form" ref={formRef} onSubmit={submit}>
        <label className="field">
          <span>{t.appointment.service}</span>
          <select
            required
            value={serviceId}
            {...invalid('service')}
            onChange={(e) => {
              setServiceId(e.target.value);
              clear('service');
            }}
          >
            <option value="" disabled>
              {t.appointment.chooseService}
            </option>
            {activeServices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.durationMinutes} {t.common.minutes} ·{' '}
                {formatPrice(s.priceGrosze, session.location.currency, tag)}
              </option>
            ))}
          </select>
          {fieldError('service')}
        </label>

        <label className="field">
          <span>{t.appointment.staff}</span>
          <select
            required
            value={staffId}
            {...invalid('staff')}
            onChange={(e) => {
              setStaffId(e.target.value);
              clear('staff');
            }}
          >
            <option value="" disabled>
              {t.appointment.chooseStaff}
            </option>
            {staffForService.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
          {fieldError('staff')}
        </label>

        <div className="row">
          <label className="field">
            <span>{t.appointment.date}</span>
            <input
              type="date"
              required
              value={date}
              {...invalid('date')}
              onChange={(e) => {
                setChosenAt(Date.now());
                setDate(e.target.value);
                clear('date');
              }}
            />
            {fieldError('date')}
          </label>
          <label className="field">
            <span>{t.appointment.time}</span>
            <input
              type="time"
              step={300}
              required
              value={time}
              {...invalid('time')}
              onChange={(e) => {
                setChosenAt(Date.now());
                setTime(e.target.value);
                clear('time');
              }}
            />
            {fieldError('time')}
          </label>
        </div>
        {draft.durationMinutes && (
          <p>
            {t.reservation.period} · {draft.durationMinutes} {t.common.minutes}
          </p>
        )}
        {canSearchClients && !customer ? (
          <div className="field">
            <label className="field">
              <span>{t.appointment.findClient}</span>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {searchError ? (
              <span className="field-error" role="alert">
                {searchError}
              </span>
            ) : null}
            {found.length ? (
              <div className="list-pick">
                {found.map((c) => (
                  <button key={c.id} type="button" onClick={() => setCustomer(c)}>
                    <strong>{c.name}</strong>
                    <span className="muted small">
                      {' '}
                      {c.phone ? formatPhone(c.phone) : (c.email ?? '')}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {customer ? (
          <div className="note row" style={{ alignItems: 'center' }}>
            <span>
              <strong>{customer.name}</strong>{' '}
              <span className="muted">{formatPhone(customer.phone ?? '')}</span>
            </span>
            <button type="button" className="link-btn" onClick={() => setCustomer(null)}>
              {t.common.cancel}
            </button>
          </div>
        ) : (
          <fieldset className="form" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small muted" style={{ marginBottom: 8 }}>
              {t.appointment.newClient}
            </legend>
            <label className="field">
              <span>{t.appointment.name}</span>
              <input
                required
                value={fresh.name}
                {...invalid('name')}
                onChange={(e) => {
                  setFresh({ ...fresh, name: e.target.value });
                  clear('name');
                }}
              />
              {fieldError('name')}
            </label>
            {/* Owner 01.12.2026: the phone (country + number) gets its own line — next to the
                    e-mail the number was squeezed into a tiny box. */}
            <div className="stack">
              <PhoneField
                label={t.appointment.phone}
                required
                value={fresh.phone}
                defaultDial={dial}
                error={problem?.field === 'phone' ? problem.text : undefined}
                onChange={(phone) => {
                  setFresh({ ...fresh, phone });
                  clear('phone');
                }}
              />
              <label className="field">
                <span>
                  {t.appointment.email} ({t.common.optional})
                </span>
                <input
                  type="email"
                  value={fresh.email}
                  {...invalid('email')}
                  onChange={(e) => {
                    setFresh({ ...fresh, email: e.target.value });
                    clear('email');
                  }}
                />
                {fieldError('email')}
              </label>
            </div>
          </fieldset>
        )}

        <label className="field">
          <span>
            {t.appointment.note} ({t.common.optional})
          </span>
          <textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>

        {inPast ? (
          <>
            <p className="note small" data-testid="walk-in-note">
              {t.appointment.walkInNote}
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={paidNow}
                onChange={(e) => setPaidNow(e.target.checked)}
              />
              <span>{t.appointment.walkInPaid}</span>
            </label>
            {paidNow ? <PaymentMethodPicker value={paidWith} onChange={setPaidWith} /> : null}
            {quoted?.salesTax ? (
              <dl className="kv" data-testid="walk-in-tax">
                <dt>{t.appointment.service}</dt>
                <dd>{money(quoted.priceGrosze)}</dd>
                {taxLines(
                  quoted,
                  {
                    serviceTax: quoted.salesTax.serviceTaxGrosze,
                    productTax: quoted.salesTax.productTaxGrosze,
                  },
                  tag,
                  locale,
                ).map(([label, cents]) => (
                  <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd>{money(cents)}</dd>
                  </Fragment>
                ))}
                <dt>{salesTaxWords(locale).total}</dt>
                <dd>
                  <strong>{money(quoted.dueGrosze)}</strong>
                </dd>
              </dl>
            ) : null}
            {quote?.error ? (
              <div>
                <FieldError id="new-item-price-error" text={quote.error} />
                <button
                  type="button"
                  className="link-btn small"
                  onClick={() => setPriceAttempt((n) => n + 1)}
                >
                  {t.common.retry}
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <div>
            <label className="check">
              <input
                type="checkbox"
                checked={skipConfirmation}
                disabled={busy}
                onChange={(e) => setSkipConfirmation(e.target.checked)}
              />
              <span>{t.appointment.skipConfirmation}</span>
            </label>
            <p className="muted small">{t.appointment.reminders}</p>
          </div>
        )}

        {askOutside && !inPast ? (
          <div>
            <label className="check">
              <input
                type="checkbox"
                checked={outside}
                {...invalid('outside')}
                onChange={(e) => {
                  setOutside(e.target.checked);
                  clear('outside');
                }}
              />
              <span>{t.appointment.outsideHours}</span>
            </label>
            {fieldError('outside')}
          </div>
        ) : null}

        {/* Task 830 (owner's rule: errors where the action is): a refusal that names no field is
            said under this button, not as a box at the top of the form. */}
        <button
          className="btn btn--block"
          disabled={busy || (!!priceQuery && !quoted)}
          aria-describedby={error ? 'new-item-save-error' : undefined}
        >
          {t.appointment.create}
        </button>
        <FieldError id="new-item-save-error" text={error} />
      </form>
    </Sheet>
  );
}
