'use client';

import type { components } from '@beauty/api-client';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import { FieldError } from '../ui';
import { checkoutCopy } from '@beauty/api-client/checkout';
import { CheckoutInfo } from './CheckoutInfo';
import { masterPicksWords } from './masterPicksWords';
import { clockText, salonTag } from '@/lib/us';
import { useSalonTag } from '../Session';

type Options = components['schemas']['MasterPickOptions'];
type Picks = components['schemas']['MasterPicks'];
type Schedule = components['schemas']['PickupSchedule'];

function usePicks<T>(url: string, auth: boolean) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    api<T>(url, { auth })
      .then((result) => {
        if (live) setData(result);
      })
      .catch((error) => {
        if (live && !(auth && error instanceof ApiError && error.status === 404)) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [url, auth, attempt]);
  const { t } = useI18n();
  const fallback = failed ? (
    <button
      type="button"
      className="link-btn"
      onClick={() => {
        setFailed(false);
        retry(attempt + 1);
      }}
    >
      {t.common.retry}
    </button>
  ) : null;
  return { data, setData, fallback };
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

export function ShareMasterPicks({ url, currency }: { url: string; currency: string }) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const w = masterPicksWords[locale];
  const { data, setData, fallback } = usePicks<Options>(url, true);
  const [selected, select] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function share() {
    setBusy(true);
    setError('');
    try {
      setData(await api<Options>(url, { method: 'POST', body: { marketOfferIds: selected } }));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  }
  if (!data) return fallback;
  if (data.shared)
    return (
      <p role="status" className="note">
        {w.shared}
      </p>
    );
  if (!data.items.length) return null;
  return (
    <details className="section">
      <summary>{w.share}</summary>
      <div className="stack" style={{ marginTop: 12 }}>
        {data.items.map((p) => (
          <label key={p.marketOfferId} className="check">
            <input
              type="checkbox"
              checked={selected.includes(p.marketOfferId)}
              disabled={busy || (selected.length >= 50 && !selected.includes(p.marketOfferId))}
              onChange={() => select(toggle(selected, p.marketOfferId))}
            />
            <span>
              {[p.name, p.variantLabel, formatPrice(p.priceGrosze, currency, tag)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </label>
        ))}
        <button
          className="btn"
          type="button"
          disabled={busy || !selected.length}
          onClick={() => void share()}
        >
          {w.share} ({selected.length})
        </button>
        <FieldError id="share-picks-error" text={error} />
      </div>
    </details>
  );
}

export function MyMasterPicks({ id }: { id: string }) {
  const { data, fallback } = usePicks<Picks>(
    '/v1/client/appointments/' + id + '/products/picks',
    false,
  );
  return data?.selection ? <PickOrder selection={data.selection} /> : fallback;
}

function PickOrder({ selection }: { selection: NonNullable<Picks['selection']> }) {
  const { t, locale } = useI18n();
  const w = masterPicksWords[locale];
  const [selected, select] = useState<string[]>([]);
  const [at, setAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const retryKey = useRef<{ body: string; key: string } | null>(null);
  const money = (n: number) => formatPrice(n, selection.currency, tag);
  const path = '/locations/' + encodeURIComponent(selection.slug) + '/shop/pickups';
  const { data: schedule, fallback } = usePicks<Schedule>('/v1/public' + path, false);
  const tag = salonTag(locale, schedule?.timezone);
  const chosen = selection.items.filter((p) => selected.includes(p.marketOfferId));
  const total = money(chosen.reduce((sum, p) => sum + p.priceGrosze, 0));
  const slot = schedule?.days
    .flatMap((day) => day.slots.map((s) => ({ ...s, date: day.date })))
    .find((s) => s.pickupAt === at);
  async function order() {
    setBusy(true);
    setError('');
    try {
      const body = {
        locale,
        country: selection.country,
        currency: selection.currency,
        pickupAt: at,
        items: chosen.map((p) => ({
          productId: p.marketOfferId,
          recommendationId: selection.id,
          expectedPriceGrosze: p.priceGrosze,
          quantity: 1,
        })),
      };
      const serialized = JSON.stringify(body);
      if (retryKey.current?.body !== serialized)
        retryKey.current = { body: serialized, key: newIdempotencyKey() };
      await api('/v1/client' + path, {
        auth: false,
        method: 'POST',
        body,
        idempotencyKey: retryKey.current.key,
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'PRICE_CHANGED' ? w.changed : errorText(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="section stack" aria-labelledby="master-picks-title">
      <h2 className="h3" id="master-picks-title">
        {fill(w.title, { staff: selection.staff })}
      </h2>
      <ul className="list">
        {(done ? chosen : selection.items).map((p) => (
          <li key={p.marketOfferId} className="stack" style={{ gap: 6 }}>
            <label className={done ? 'stack' : 'check'}>
              {!done && (
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selected.includes(p.marketOfferId)}
                  onChange={() => {
                    select(toggle(selected, p.marketOfferId));
                    setError('');
                  }}
                />
              )}
              <span>
                <strong>{[p.name, p.variantLabel].filter(Boolean).join(' · ')}</strong> ·{' '}
                {money(p.priceGrosze)}
                <br />
                <span className="small muted">
                  {w.seller} ·{' '}
                  {[...new Set([p.seller, p.salon, p.city])].filter(Boolean).join(' · ')}
                </span>
              </span>
            </label>
            {!done && p.comparisons.length > 0 && (
              <details className="small">
                <summary>{w.compare}</summary>
                {p.comparisons.map((other, i) => (
                  <p key={i}>
                    {[...new Set([other.seller, other.salon, other.city])]
                      .filter(Boolean)
                      .join(' · ')}{' '}
                    · {money(other.priceGrosze)}
                  </p>
                ))}
              </details>
            )}
          </li>
        ))}
      </ul>
      {chosen.length > 0 && <strong>{fill(t.visitProducts.total, { amount: total })}</strong>}
      {done ? (
        <p role="status">
          {w.done} · {slot?.date} · {slot ? clockText(slot.time, tag) : null}
        </p>
      ) : chosen.length > 0 ? (
        <>
          {schedule ? (
            schedule.days.length ? (
              <label className="field">
                <span>
                  {w.time} · {schedule.timezone}
                </span>
                <select
                  value={at}
                  disabled={busy}
                  onChange={(e) => {
                    setAt(e.target.value);
                    setError('');
                  }}
                >
                  <option value="">—</option>
                  {schedule.days.map((day) => (
                    <optgroup key={day.date} label={day.date}>
                      {day.slots.map((s) => (
                        <option key={s.pickupAt} value={s.pickupAt}>
                          {day.date} · {clockText(s.time, tag)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ) : (
              <p>{t.salonProducts.unavailable}</p>
            )
          ) : (
            (fallback ?? <p>{t.common.loading}</p>)
          )}
          <CheckoutInfo items={chosen} />
          <button
            type="button"
            className="btn"
            disabled={busy || !slot}
            onClick={() => void order()}
          >
            {checkoutCopy[locale].order}
          </button>
          <FieldError id="pick-order-error" text={error} />
        </>
      ) : null}
    </section>
  );
}
