'use client';

import type { StoreLinks } from '@/lib/install-banner';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { ClientAppointment, VisitCoupons } from '@/lib/types';
import { AppointmentManager } from '../booking/ManageAppointment';
import { MyMasterPicks } from '../shop/MasterPicks';
import { FieldError } from '../ui';
import { receiptLines, withTax } from '@/lib/client-tax';
import { announceClientSession } from '@/lib/client-session';
import { bookAgainHref, SignIn } from './ClientVisits';

/** One visit in the "My visits" app: move, cancel, coupons, book again. */
export function ClientVisit({ id, stores }: { id: string; stores: StoreLinks }) {
  const { t, locale } = useI18n();
  const [revision, setRevision] = useState(0);
  return (
    <AppointmentManager<ClientAppointment>
      key={revision}
      stores={stores}
      endpoint={`/v1/client/appointments/${id}`}
      title={t.visits.title}
      signIn={(retry) => (
        <SignIn
          onSignedIn={() => {
            announceClientSession();
            retry();
          }}
        />
      )}
      // Like the visit link (/m/[token]): "Na wizycie użyto" once the visit took place.
      usedProducts
      top={
        <Link className="link-btn small" href={`/${locale}/c`}>
          ← {t.visits.allVisits}
        </Link>
      }
      extra={(a, update) => {
        const href = bookAgainHref(locale, a);
        return (
          <>
            {a.receipt ? <Receipt receipt={a.receipt} currency={a.currency} /> : null}
            {a.status === 'completed' ? <MyMasterPicks key={a.id} id={a.id} /> : null}
            {a.status === 'confirmed' ? (
              <CheckCancellation
                id={a.id}
                onCancelled={update}
                onExpired={() => setRevision((n) => n + 1)}
              />
            ) : null}
            <VisitCouponsPicker appointment={a} onChanged={update} />
            {href ? (
              <Link className="btn btn--quiet btn--block" href={href}>
                {t.visits.bookAgain}
              </Link>
            ) : null}
          </>
        );
      }}
    />
  );
}

/**
 * The client's coupons for this visit (task 10d): the one in use with the price to pay, and
 * the others with what each takes off — until the salon's deadline for changes.
 */
function VisitCouponsPicker({
  appointment: a,
  onChanged,
}: {
  appointment: ClientAppointment;
  onChanged: (changed: ClientAppointment) => void;
}) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  const money = (hundredths: number) => formatPrice(hundredths, a.currency, tag);
  const url = `/v1/client/appointments/${a.id}/coupons`;
  const open = a.status === 'confirmed' && a.canChange;
  const [coupons, setCoupons] = useState<VisitCoupons | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Task 758 (owner's rule: errors where the action is): a refused "Użyj" or "Nie używaj" is said
   * under that coupon, not as a box above the coupons.
   */
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api<VisitCoupons>(url, { auth: false })
      .then((data) => {
        if (live) setCoupons(data);
      })
      // Without the list the visit still works; coupons are simply not offered.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [url, open, a.discountGrosze]);

  async function change(couponId: string, path: string, body?: object) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api<ClientAppointment>(path, { method: 'POST', auth: false, body }));
    } catch (err) {
      setError({ id: couponId, text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  }

  const offered = open ? (coupons?.available ?? []) : [];
  if (a.coupons.length === 0 && offered.length === 0) return null;
  const errorId = (couponId: string) => `visit-coupon-${couponId}-error`;
  const errorFor = (couponId: string) => (error?.id === couponId ? error.text : undefined);
  // The coupon may have moved (used ↔ offered) or gone after the answer: then under the heading.
  const lostError =
    error && ![...a.coupons, ...offered].some((c) => c.id === error.id) ? error.text : undefined;
  return (
    <section className="stack" style={{ gap: 8 }} aria-label={t.visits.coupons}>
      <h2 className="small">{t.visits.coupons}</h2>
      <FieldError id="visit-coupons-error" text={lostError} />
      {a.coupons.length > 0 ? (
        <div className="summary">
          {a.coupons.map((c) => (
            <span key={c.id} className="stack" style={{ gap: 2 }}>
              <span className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  {t.visits.couponUsed}: {c.name} · −{money(c.discountGrosze)}
                </span>
                {open ? (
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={busy}
                    aria-describedby={errorFor(c.id) ? errorId(c.id) : undefined}
                    onClick={() => void change(c.id, `${url}/${c.id}/remove`)}
                  >
                    {t.visits.couponRemove}
                  </button>
                ) : null}
              </span>
              <FieldError id={errorId(c.id)} text={errorFor(c.id)} />
            </span>
          ))}
          <span className="big">
            {t.visits.toPay}:{' '}
            {withTax(money(a.service.priceGrosze - a.discountGrosze), a.plusTax, locale)}
          </span>
        </div>
      ) : null}
      {offered.length > 0 ? (
        <>
          <p className="small muted">{t.visits.couponsHint}</p>
          <ul className="history">
            {offered.map((c) => (
              <li key={c.id} className={errorFor(c.id) ? 'history__row--error' : undefined}>
                <span>
                  {c.name}
                  {c.problem ? (
                    <span className="muted small"> · {t.visits.couponProblem[c.problem]}</span>
                  ) : null}
                </span>
                {c.problem ? null : (
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={busy}
                    aria-describedby={errorFor(c.id) ? errorId(c.id) : undefined}
                    onClick={() => void change(c.id, url, { couponId: c.id })}
                  >
                    {t.visits.couponUse}
                    {c.discountGrosze !== null ? ` −${money(c.discountGrosze)}` : ''}
                  </button>
                )}
                <FieldError id={errorId(c.id)} text={errorFor(c.id)} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

// Only replace a confirmed visit on cancellation. A background read must not undo local changes.
function CheckCancellation({
  id,
  onCancelled,
  onExpired,
}: {
  id: string;
  onCancelled: (a: ClientAppointment) => void;
  onExpired: () => void;
}) {
  useEffect(() => {
    let live = true;
    let pending = false;
    async function check() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const visit = await api<ClientAppointment>('/v1/client/appointments/' + id, {
          auth: false,
        });
        if (live && visit.status === 'cancelled') onCancelled(visit);
      } catch (err) {
        if (live && err instanceof ApiError && err.status === 401) onExpired();
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(check, 60000);
    window.addEventListener('focus', check);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [id, onCancelled, onExpired]);
  return null;
}

/** A paid visit at a salon in the USA: what was bought, the sales tax, the tip and the total. */
function Receipt(props: { receipt: NonNullable<ClientAppointment['receipt']>; currency: string }) {
  const { locale } = useI18n();
  const { title, items, lines, total, paid } = receiptLines(props.receipt, locale);
  const money = (n: number) =>
    (n < 0 ? '−' : '') + formatPrice(Math.abs(n), props.currency, LOCALE_TAGS[locale]);
  return (
    <section className="stack" style={{ gap: 8 }} data-testid="visit-receipt">
      <h2 className="small">{title}</h2>
      <div className="summary">
        {[...items, ...lines].map(([label, sum], i) => (
          <span key={i} className="row" style={{ justifyContent: 'space-between' }}>
            <span>{label}</span>
            <span>{money(sum)}</span>
          </span>
        ))}
        <span className="row big" style={{ justifyContent: 'space-between' }}>
          <span>{total[0]}</span>
          <span>{money(total[1])}</span>
        </span>
        <span className="small muted">{paid}</span>
      </div>
    </section>
  );
}
