'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { CONTACT_ORDER, contactProblems, type ContactField } from '@/lib/contact-check';
import type { WaitlistJoined } from '@/lib/types';
import { clockText, salonTag } from '@/lib/us';
import { FieldError } from '../ui';

/**
 * Task 50: on a full day — "Powiadom mnie, gdy zwolni się termin". Name and email (prefilled
 * from the booking form if typed), the salon's terms; one email when a time becomes free.
 * Owner 08.12.2026: "Tylko w wybranych godzinach" — od – do (whole day by default); a client
 * signed in to "My visits" joins with their own email and confirms a held time there. No
 * automatic booking any more (the former "Zapisz mnie automatycznie").
 */
type Problems = Partial<Record<'name' | 'phone' | 'email' | 'terms' | 'window', string>>;

/** Half hours for the "od – do" pickers. */
const HOURS = Array.from({ length: 37 }, (_, i) => {
  const minutes = 6 * 60 + i * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 ? '30' : '00'}`;
});
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/**
 * Task Q5 (errors at the field): the server's answer about the name, phone or e-mail as errors at
 * those fields; null when it is about something else (then the box on top says it).
 */
function fieldProblems(t: ReturnType<typeof useI18n>['t'], err: unknown): Problems | null {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return null;
  if (!Array.isArray(err.details)) return null;
  const texts = {
    name: t.booking.nameInvalid,
    phone: t.booking.phoneInvalid,
    email: t.booking.emailInvalid,
    acceptTerms: t.booking.termsRequired,
    windowFrom: t.booking.waitlistWindowInvalid,
    windowTo: t.booking.waitlistWindowInvalid,
  } as const;
  const found: Problems = {};
  for (const detail of err.details as { path?: string }[]) {
    const field = detail.path as keyof typeof texts;
    if (!(field in texts)) continue;
    found[
      field === 'acceptTerms'
        ? 'terms'
        : field === 'windowFrom' || field === 'windowTo'
          ? 'window'
          : field
    ] = texts[field];
  }
  return Object.keys(found).length > 0 ? found : null;
}

/** Task 688: where the cursor goes for an error found before sending. */
const WAITLIST_FIELD: Record<ContactField, string> = {
  name: '#waitlist-name',
  phone: 'input[type="tel"]',
  email: 'input[type="email"]',
  terms: '#waitlist-terms',
};

export function WaitlistForm(props: {
  slug: string;
  serviceId: string;
  staffId?: string;
  date: string;
  /** The salon's: hours read "3:30 PM" in the USA; the API still gets "15:30". */
  timeZone: string;
  name: string;
  email: string;
  /** Task Q8: the signed-in client's email (their own list; they confirm a held time there). */
  signedInAs?: string | null;
}) {
  const { t, locale } = useI18n();
  const tag = salonTag(locale, props.timeZone);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(props.name);
  const [email, setEmail] = useState(props.email);
  const [accept, setAccept] = useState(false);
  /** Owner 08.12.2026: only free times between `from` and `to`; off = the whole day. */
  const [hours, setHours] = useState(false);
  const [from, setFrom] = useState('12:00');
  const [to, setTo] = useState('19:00');
  /** Errors shown at their own field (task Q5); typing in the field takes its error away. */
  const [problems, setProblems] = useState<Problems>({});
  const signedIn = Boolean(props.signedInAs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError('');
    setProblems({});
    const common = {
      serviceId: props.serviceId,
      ...(props.staffId ? { staffId: props.staffId } : {}),
      date: props.date,
      name,
      locale,
      acceptTerms: accept,
      ...(hours ? { windowFrom: from, windowTo: to } : {}),
    };
    // Task 688 (owner's rule: errors at the field): no browser checks (they showed a bubble) — an
    // empty or wrong field and the unticked terms are said under them; the cursor to the first.
    const found = contactProblems(
      {
        name,
        email: signedIn ? undefined : email,
        acceptTerms: accept,
      },
      {
        name: t.booking.nameInvalid,
        phone: t.booking.phoneInvalid,
        email: t.booking.emailInvalid,
        terms: t.booking.termsRequired,
      },
    );
    const badWindow = hours && minutesOf(to) - minutesOf(from) < 30;
    const first = CONTACT_ORDER.find((field) => found[field]);
    if (first || badWindow) {
      setProblems(badWindow ? { ...found, window: t.booking.waitlistWindowInvalid } : found);
      form.querySelector<HTMLElement>(first ? WAITLIST_FIELD[first] : '#waitlist-to')?.focus();
      return;
    }
    setBusy(true);
    try {
      if (signedIn) {
        // Task Q8: the signed-in client's own list (the email is theirs, confirmed already).
        await api<WaitlistJoined>(`/v1/client/waitlist/locations/${props.slug}`, {
          method: 'POST',
          auth: false,
          body: common,
        });
      } else {
        await api<WaitlistJoined>(`/v1/public/locations/${props.slug}/waitlist`, {
          method: 'POST',
          auth: false,
          body: { ...common, email },
        });
      }
      setDone(true);
    } catch (err) {
      const found = fieldProblems(t, err);
      if (found) setProblems(found);
      else setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  const fixed = (field: keyof Problems) =>
    setProblems((current) => {
      if (!current[field]) return current;
      const { [field]: _gone, ...rest } = current;
      return rest;
    });

  if (done) {
    return (
      <p className="note" role="status">
        {signedIn ? t.booking.waitlistHoldDone : t.booking.waitlistDone}
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="btn btn--quiet" onClick={() => setOpen(true)}>
        {t.booking.waitlistOpen}
      </button>
    );
  }
  return (
    <form
      noValidate
      className="form stack"
      onSubmit={(e) => void submit(e)}
      aria-label={t.booking.waitlistOpen}
    >
      <p className="small muted">{t.booking.waitlistHint}</p>
      <label className="field">
        <span>{t.booking.name}</span>
        <input
          id="waitlist-name"
          required
          maxLength={100}
          // The button the client pressed is gone — the cursor goes to the first field.
          autoFocus
          autoComplete="name"
          value={name}
          aria-invalid={problems.name ? true : undefined}
          aria-describedby={problems.name ? 'waitlist-name-error' : undefined}
          onChange={(e) => {
            fixed('name');
            setName(e.target.value);
          }}
        />
        <FieldError id="waitlist-name-error" text={problems.name} />
      </label>
      {signedIn ? (
        <p className="small muted">{props.signedInAs}</p>
      ) : (
        <label className="field">
          <span>{t.booking.email}</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            aria-invalid={problems.email ? true : undefined}
            aria-describedby={problems.email ? 'waitlist-email-error' : undefined}
            onChange={(e) => {
              fixed('email');
              setEmail(e.target.value);
            }}
          />
          <FieldError id="waitlist-email-error" text={problems.email} />
        </label>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={hours}
          onChange={(e) => {
            fixed('window');
            setHours(e.target.checked);
          }}
        />
        <span>{t.booking.waitlistWindow}</span>
      </label>
      {hours ? (
        <div className="row" role="group" aria-label={t.booking.waitlistWindow}>
          <label className="field">
            <span>{t.booking.waitlistFrom}</span>
            <select
              id="waitlist-from"
              value={from}
              aria-invalid={problems.window ? true : undefined}
              onChange={(e) => {
                fixed('window');
                setFrom(e.target.value);
              }}
            >
              {HOURS.slice(0, -1).map((h) => (
                <option key={h} value={h}>
                  {clockText(h, tag)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t.booking.waitlistTo}</span>
            <select
              id="waitlist-to"
              value={to}
              aria-invalid={problems.window ? true : undefined}
              aria-describedby={problems.window ? 'waitlist-window-error' : undefined}
              onChange={(e) => {
                fixed('window');
                setTo(e.target.value);
              }}
            >
              {HOURS.slice(1).map((h) => (
                <option key={h} value={h}>
                  {clockText(h, tag)}
                </option>
              ))}
            </select>
            <FieldError id="waitlist-window-error" text={problems.window} />
          </label>
        </div>
      ) : null}
      <label className="check">
        <input
          id="waitlist-terms"
          type="checkbox"
          required
          checked={accept}
          aria-invalid={problems.terms ? true : undefined}
          aria-describedby={problems.terms ? 'waitlist-terms-error' : undefined}
          onChange={(e) => {
            fixed('terms');
            setAccept(e.target.checked);
          }}
        />
        <span>
          {t.legal.acceptBefore}
          <a href={`/${locale}/b/${props.slug}/regulamin`} target="_blank" rel="noopener">
            {t.legal.acceptTerms}
          </a>
          {t.legal.acceptMiddle}
          <a href={`/${locale}/b/${props.slug}/privacy`} target="_blank" rel="noopener">
            {t.legal.acceptPrivacy}
          </a>
          {t.legal.acceptAfter}
          <FieldError id="waitlist-terms-error" text={problems.terms} />
        </span>
      </label>
      <button
        className="btn"
        disabled={busy}
        aria-describedby={error ? 'waitlist-submit-error' : undefined}
      >
        {t.booking.waitlistSubmit}
      </button>
      {/* Task 762 (owner's rule: errors where the action is): a refusal that is not about one
          field is said right under "Zapisz mnie na listę", not above the form. */}
      <FieldError id="waitlist-submit-error" text={error} />
    </form>
  );
}
