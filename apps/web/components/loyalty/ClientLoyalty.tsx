'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSession, useSalonTag } from '@/components/Session';
import { ErrorBox, FieldError, Spinner } from '@/components/ui';
import { useSubmitLock } from '@/lib/submit-lock';
import { api, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { currencySymbol, formatPrice } from '@/lib/time';
import type { LoyaltyAccount, LoyaltyProgram } from '@/lib/types';

/** Salon bonuses, manual adjustments and existing coupons in the client card. */
export function ClientLoyalty({ orgId, customerId }: { orgId: string; customerId: string }) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const { currency: salonCurrency, timezone } = useSession().location;
  const org = `/v1/organizations/${orgId}`;
  const [account, setAccount] = useState<LoyaltyAccount | null>(null);
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);
  const [error, setError] = useState('');
  /**
   * Task 763 (owner's rule: errors where the action is): a refused "Wymień", "Anuluj kupon" or
   * "Zapisz zmianę" is said under that reward, coupon or button — not as a box at the top of
   * "Bonusy". `where` is `reward:<id>`, `coupon:<id>` or `adjust`.
   */
  const [actionError, setActionError] = useState<{ where: string; text: string } | null>(null);
  const errorAt = (where: string) => (actionError?.where === where ? actionError.text : undefined);
  const errorId = (where: string) => `bonus-${customerId}-${where.replace(':', '-')}-error`;
  const [message, setMessage] = useState('');
  const { busy, lock, unlock } = useSubmitLock();
  const retry = useRef<{ request: string; key: string } | null>(null);
  const [adjust, setAdjust] = useState({ points: '', reason: '' });
  /**
   * Task 692 (owner's rule: errors at the field): a missing, zero or too big number and a too
   * short reason are said under their field instead of a silent button or the browser's bubble.
   */
  const [adjustProblems, setAdjustProblems] = useState<
    Partial<Record<'points' | 'reason', string>>
  >({});

  const load = useCallback(async () => {
    const [a, p] = await Promise.all([
      api<LoyaltyAccount>(`${org}/loyalty/accounts/${customerId}`),
      api<LoyaltyProgram>(`${org}/loyalty/program`),
    ]);
    setAccount(a);
    setProgram(p);
  }, [org, customerId]);

  useEffect(() => {
    load().catch((err) => setError(errorText(t, err)));
  }, [load, t]);

  async function run(where: string, action: () => Promise<string | void>) {
    if (!lock()) return;
    setError('');
    setActionError(null);
    setMessage('');
    try {
      const done = await action();
      await load();
      if (done) setMessage(done);
    } catch (err) {
      setActionError({ where, text: errorText(t, err) });
    } finally {
      unlock();
    }
  }

  if (!account || !program) {
    return (
      <section className="section">
        <h3>{t.loyalty.clientTitle}</h3>
        {error ? <ErrorBox>{error}</ErrorBox> : <Spinner />}
      </section>
    );
  }

  // The balance in the currency of this branch (owner 01.01.2027); the others are only shown.
  const currency = salonCurrency;
  const accounts = account.accounts ?? [{ ...account, currency: account.currency ?? currency }];
  const own = accounts.find((a) => a.currency === currency);
  const others = accounts.filter((a) => a.currency !== currency && a.balance > 0);
  const money = (amount: number) => formatPrice(Math.round(amount * 100), currency, tag);
  const symbol = currencySymbol(currency, tag);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(tag, {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(iso));

  function saveAdjust(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const points = Math.round(Number(adjust.points.replace(',', '.')) * 100);
    const found: Partial<Record<'points' | 'reason', string>> = {};
    if (!adjust.points.trim()) found.points = t.onboarding.fieldRequired;
    else if (
      !/^-?\d+([.,]\d{1,2})?$/.test(adjust.points) ||
      !Number.isInteger(points) ||
      points === 0 ||
      Math.abs(points) > 100000
    ) {
      found.points = fill(t.loyalty.adjustPointsInvalid, { currency: symbol });
    }
    if (!adjust.reason.trim()) found.reason = t.onboarding.fieldRequired;
    else if (adjust.reason.trim().length < 3) found.reason = t.loyalty.adjustReasonShort;
    setAdjustProblems(found);
    const first = (['points', 'reason'] as const).find((field) => found[field]);
    if (first) {
      e.currentTarget.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
      return;
    }
    void run('adjust', async () => {
      const path = `${org}/loyalty/accounts/${customerId}/adjustments`;
      const body = { points: points / 100, reason: adjust.reason.trim(), currency };
      const request = JSON.stringify([path, body]);
      if (retry.current?.request !== request) retry.current = { request, key: newIdempotencyKey() };
      await api(path, { method: 'POST', body, idempotencyKey: retry.current.key });
      retry.current = null;
      setAdjust({ points: '', reason: '' });
      return t.actions.saved;
    });
  }

  return (
    <section className="section" aria-labelledby={`bonus-${customerId}`}>
      <h3 id={`bonus-${customerId}`}>{t.loyalty.clientTitle}</h3>
      <ErrorBox>{error}</ErrorBox>
      {message ? (
        <p className="note" role="status">
          {message}
        </p>
      ) : null}
      {!program.enabled ? (
        <p className="small muted">
          <Link href={`/${locale}/app/loyalty`}>{t.loyalty.programOff}</Link>
        </p>
      ) : null}
      <div>
        <strong>{money(own?.balance ?? 0)}</strong>
        {others.map((a) => (
          <div key={a.currency}>
            {fill(t.loyalty.otherBalance, {
              amount: formatPrice(Math.round(a.balance * 100), a.currency, tag),
            })}
          </div>
        ))}
        <div className="small muted">
          {fill(t.loyalty.lifetime, { count: money(own?.lifetimeEarned ?? 0) })}
        </div>
      </div>
      {account.tier ? (
        <div>
          <span className="chip">
            {account.tier.current
              ? fill(t.loyalty.tierCurrent, { name: account.tier.current.name }) +
                ((account.tier.current.bonusTenths ?? 10) > 10
                  ? ` · ×${(account.tier.current.bonusTenths! / 10).toLocaleString(tag)}`
                  : '') +
                (account.tier.current.discountPercent
                  ? ` · −${account.tier.current.discountPercent}%`
                  : '')
              : t.loyalty.tierBelow}
          </span>{' '}
          <span className="small muted">
            {account.tier.next
              ? account.tier.basis === 'visits'
                ? fill(t.loyalty.tierNextVisits, {
                    name: account.tier.next.name,
                    count: String(account.tier.next.missing),
                  })
                : fill(t.loyalty.tierNextSpend, {
                    name: account.tier.next.name,
                    amount: formatPrice(
                      account.tier.next.missing,
                      account.tier.currency ?? currency,
                      tag,
                    ),
                  })
              : t.loyalty.tierTop}
          </span>
        </div>
      ) : null}

      <div className="stack" style={{ gap: 8 }}>
        <h4>{t.loyalty.coupons}</h4>
        {account.coupons.length === 0 ? (
          <p className="small muted">{t.loyalty.noCoupons}</p>
        ) : (
          <ul className="history" aria-label={t.loyalty.coupons}>
            {account.coupons.map((c) => (
              <li
                key={c.id}
                className={errorAt(`coupon:${c.id}`) ? 'history__row--error' : undefined}
              >
                <span>
                  <strong>{c.code}</strong> · {c.name}
                  <span className="muted" style={{ display: 'block' }}>
                    {t.loyalty[`coupon_${c.status}`]}
                    {c.status === 'active' && c.expiresAt
                      ? ` · ${fill(t.loyalty.validUntil, { date: date(c.expiresAt) })}`
                      : ''}
                  </span>
                </span>
                {c.status === 'active' ? (
                  <button
                    type="button"
                    className="link-btn small"
                    aria-label={`${t.loyalty.cancelCoupon} ${c.code}`}
                    aria-describedby={
                      errorAt(`coupon:${c.id}`) ? errorId(`coupon:${c.id}`) : undefined
                    }
                    disabled={busy}
                    onClick={() =>
                      void run(`coupon:${c.id}`, async () => {
                        await api(`${org}/loyalty/coupons/${c.id}/cancel`, {
                          method: 'POST',
                          body: { version: c.version },
                        });
                      })
                    }
                  >
                    {t.loyalty.cancelCoupon}
                  </button>
                ) : null}
                <FieldError id={errorId(`coupon:${c.id}`)} text={errorAt(`coupon:${c.id}`)} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <form noValidate className="form" onSubmit={saveAdjust} aria-label={t.loyalty.adjustTitle}>
        <h4>{t.loyalty.adjustTitle}</h4>
        <div className="row">
          <label className="field" style={{ flex: '0 1 140px' }}>
            <span>{fill(t.loyalty.adjustPoints, { currency: symbol })}</span>
            <input
              type="text"
              required
              disabled={busy}
              name="points"
              value={adjust.points}
              aria-invalid={adjustProblems.points ? true : undefined}
              aria-describedby={
                adjustProblems.points ? `adjust-points-error-${customerId}` : undefined
              }
              onChange={(e) => {
                setAdjust({ ...adjust, points: e.target.value });
                setAdjustProblems({ ...adjustProblems, points: undefined });
              }}
            />
            <FieldError id={`adjust-points-error-${customerId}`} text={adjustProblems.points} />
          </label>
          <label className="field">
            <span>{t.loyalty.adjustReason}</span>
            <input
              required
              minLength={3}
              maxLength={500}
              name="reason"
              disabled={busy}
              value={adjust.reason}
              aria-invalid={adjustProblems.reason ? true : undefined}
              aria-describedby={
                adjustProblems.reason ? `adjust-reason-error-${customerId}` : undefined
              }
              onChange={(e) => {
                setAdjust({ ...adjust, reason: e.target.value });
                setAdjustProblems({ ...adjustProblems, reason: undefined });
              }}
            />
            <FieldError id={`adjust-reason-error-${customerId}`} text={adjustProblems.reason} />
          </label>
        </div>
        <button
          className="btn btn--quiet"
          disabled={busy}
          aria-describedby={errorAt('adjust') ? errorId('adjust') : undefined}
        >
          {t.loyalty.adjust}
        </button>
        <FieldError id={errorId('adjust')} text={errorAt('adjust')} />
      </form>

      {account.transactions.length ? (
        <div className="stack" style={{ gap: 8 }}>
          <h4>{t.loyalty.clientHistory}</h4>
          <ul className="history">
            {account.transactions.map((h) => (
              <li key={h.id}>
                <span>
                  {t.loyalty[`type_${h.type}`]}
                  {h.note ? <span className="muted"> — {h.note}</span> : null}
                  <span className="muted" style={{ display: 'block' }}>
                    {date(h.createdAt)}
                  </span>
                </span>
                <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <strong>
                    {h.points > 0 ? '+' : ''}
                    {money(h.points)}
                  </strong>
                  <span className="muted" style={{ display: 'block' }}>
                    {fill(t.loyalty.balanceAfter, { count: money(h.balanceAfter) })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
