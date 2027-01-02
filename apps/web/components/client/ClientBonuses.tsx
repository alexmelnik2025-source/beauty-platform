'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { deviceTimeZone, salonTag } from '@/lib/us';
import type { Dict } from '@/lib/i18n/pl';
import { useOnReturn } from '@/lib/on-return';
import { formatPrice } from '@/lib/time';
import type { ClientLoyalty, ClientLoyaltyCard } from '@/lib/types';
import { RetryBox, Spinner } from '../ui';
import { levelWords } from './levelWords';

type Reward = ClientLoyaltyCard['rewards'][number];
type Coupon = ClientLoyaltyCard['coupons'][number];

function rewardText(t: Dict, r: Pick<Reward, 'kind' | 'discountPercent' | 'freeServiceName'>) {
  return r.kind === 'discount_percent'
    ? fill(t.loyalty.discountLabel, { percent: String(r.discountPercent ?? 0) })
    : fill(t.loyalty.freeLabel, { service: r.freeServiceName ?? '' });
}

/** "Moje bonusy": balances, coupons and history in each salon. */
export function ClientBonuses({ onSignedOut }: { onSignedOut: () => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<ClientLoyaltyCard[] | null>(null);
  const [error, setError] = useState('');

  // Only the latest answer counts; once the tab is closed, none does.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await api<ClientLoyalty>('/v1/client/loyalty', { auth: false });
      if (request !== latest.current) return;
      setItems(res.items);
      setError('');
    } catch (err) {
      if (request !== latest.current) return;
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setError(errorText(t, err));
    }
  }, [t, onSignedOut]);
  useEffect(() => {
    void load();
    return () => {
      latest.current++;
    };
  }, [load]);
  useOnReturn(load);

  // A failed refresh keeps the bonuses already shown.
  if (items === null)
    return error ? <RetryBox onRetry={() => void load()}>{error}</RetryBox> : <Spinner />;
  // Owner's rule 30.11.2026: only visits booked in the client app earn — one quiet line.
  const appOnly = (
    <p className="small muted" data-testid="bonuses-app-only">
      {t.bonuses.appOnly}
    </p>
  );
  if (items.length === 0) {
    return (
      <>
        <p className="note">{t.bonuses.empty}</p>
        {appOnly}
      </>
    );
  }
  return (
    <div className="stack">
      {appOnly}
      {items.map((card) => (
        <BonusCard key={card.organization.id} card={card} />
      ))}
    </div>
  );
}

function BonusCard({ card }: { card: ClientLoyaltyCard }) {
  const { t, locale } = useI18n();
  // The program belongs to the company, not to one salon: the reader's own place decides.
  const tag = salonTag(locale, deviceTimeZone());
  const money = (amount: number, currency: string) =>
    formatPrice(Math.round(amount * 100), currency, tag);
  // One balance per currency of the salon's branches (owner 01.01.2027), never added up.
  const accounts = card.accounts ?? [card];
  const history = accounts
    .flatMap((a) => a.history.map((h) => ({ ...h, currency: a.currency })))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const date = (iso: string) =>
    new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric' }).format(
      new Date(iso),
    );
  const headingId = `bonus-${card.organization.id}`;
  return (
    <section className="bonus-card" aria-labelledby={headingId}>
      <div className="bonus-head">
        <h2 id={headingId}>{card.organization.name}</h2>
        {card.bookingSlug ? (
          <Link className="btn btn--quiet btn--small" href={`/${locale}/b/${card.bookingSlug}`}>
            {t.bonuses.book}
          </Link>
        ) : null}
      </div>
      {accounts.map((a) => (
        <p key={a.currency} className="bonus-balance">
          <strong>{money(a.balance, a.currency)}</strong>
        </p>
      ))}
      {!card.enabled ? <p className="small muted">{t.bonuses.programOff}</p> : null}

      {card.enabled ? (
        <>
          {card.tier ? (
            <p className="small">
              <strong>
                {card.tier.current
                  ? fill(t.bonuses.tier, { name: card.tier.current.name })
                  : t.bonuses.tierNone}
              </strong>{' '}
              <span className="muted">
                ·{' '}
                {!card.tier.next
                  ? t.bonuses.tierTop
                  : card.tier.basis === 'visits'
                    ? fill(t.bonuses.tierNextVisits, {
                        name: card.tier.next.name,
                        count: String(card.tier.next.missing),
                      })
                    : fill(t.bonuses.tierNextSpend, {
                        name: card.tier.next.name,
                        amount: formatPrice(
                          card.tier.next.missing,
                          card.tier.currency ?? card.currency,
                          tag,
                        ),
                      })}
              </span>
            </p>
          ) : null}
          <Level card={card} tag={tag} />
          <Extras card={card} />
        </>
      ) : null}

      <Coupons coupons={card.coupons} date={date} />

      {history.length ? (
        <details className="bonus-history">
          <summary>{t.bonuses.history}</summary>
          <ul className="history">
            {history.map((h) => (
              <li key={h.id}>
                <span>
                  {t.loyalty[`type_${h.type}`]}
                  {h.serviceName ? ` · ${h.serviceName}` : ''}
                  <span className="muted" style={{ display: 'block' }}>
                    {date(h.createdAt)}
                    {h.expiresAt && h.points > 0
                      ? ` · ${fill(t.loyalty.validUntil, { date: date(h.expiresAt) })}`
                      : ''}
                  </span>
                </span>
                <strong>
                  {h.points > 0 ? '+' : ''}
                  {money(h.points, h.currency)}
                </strong>
              </li>
            ))}
          </ul>
          <p className="small muted">
            {fill(t.loyalty.lifetime, {
              count: accounts.map((a) => money(a.lifetimeEarned, a.currency)).join(' · '),
            })}
          </p>
        </details>
      ) : null}
    </section>
  );
}

/** Task 19: the salon's "more for a visit" rules — ×2 on quiet days, at a specialist, when back soon. */
function Extras({ card }: { card: ClientLoyaltyCard }) {
  const { t, locale } = useI18n();
  if (card.bonuses.length === 0) return null;
  const tag = salonTag(locale, deviceTimeZone());
  // 2023-01-02 was a Monday: ISO weekday n is that date + n − 1 days.
  const day = (n: number) =>
    new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2023, 0, 1 + n)),
    );
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3>{t.bonuses.extraTitle}</h3>
      <ul className="history" aria-label={`${t.bonuses.extraTitle}: ${card.organization.name}`}>
        {card.bonuses.map((b, i) => (
          <li key={i}>
            <span>
              <strong>{b.name}</strong>
              <span className="muted" style={{ display: 'block' }}>
                {[
                  b.weekdays.map(day).join(', '),
                  b.staffNames.length
                    ? fill(t.bonuses.extraAt, { names: b.staffNames.join(', ') })
                    : '',
                  b.withinDays ? fill(t.bonuses.extraWithin, { days: String(b.withinDays) }) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="chip chip--ready">
              {[
                b.multiplier > 1 ? `×${b.multiplier}` : '',
                b.extraPoints
                  ? (card.accounts ?? [card])
                      .map((a) => `+${formatPrice(b.extraPoints * 100, a.currency, tag)}`)
                      .join(' / ')
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Coupons({ coupons, date }: { coupons: Coupon[]; date: (iso: string) => string }) {
  const { t } = useI18n();
  if (coupons.length === 0) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3>{t.bonuses.coupons}</h3>
      <p className="small muted">{t.bonuses.couponHint}</p>
      <ul className="history" aria-label={t.bonuses.coupons}>
        {coupons.map((c) => (
          <li key={c.id} className={c.status === 'active' ? '' : 'muted'}>
            <span>
              <strong className="coupon-code">{c.code}</strong> · {c.name}
              <span className="muted" style={{ display: 'block' }}>
                {rewardText(t, c)}
                {c.serviceNames.length
                  ? ` · ${fill(t.bonuses.onlyFor, { services: c.serviceNames.join(', ') })}`
                  : ''}
              </span>
            </span>
            <span className="small" style={{ textAlign: 'right' }}>
              {t.loyalty[`coupon_${c.status}`]}
              {c.status === 'active' && c.expiresAt ? (
                <span className="muted" style={{ display: 'block' }}>
                  {fill(t.loyalty.validUntil, { date: date(c.expiresAt) })}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** N26: what my tier gives. The discount is added by the salon at payment. */
function Level({ card, tag }: { card: ClientLoyaltyCard; tag: string }) {
  const { locale } = useI18n();
  const w = levelWords[locale];
  const mine = card.tier?.current;
  if (!mine) return null;
  const times = mine.bonusTenths ?? 10;
  const gives = [
    times > 10 && fill(w.times, { times: `×${(times / 10).toLocaleString(tag)}` }),
    mine.discountPercent > 0 && fill(w.discount, { percent: `${mine.discountPercent}%` }),
  ].filter(Boolean);
  return gives.length ? (
    <p className="small">
      <strong>{gives.join(' · ')}</strong> <span className="muted">· {w.note}</span>
    </p>
  ) : null;
}
