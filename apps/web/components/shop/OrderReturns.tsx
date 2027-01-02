'use client';

import { useEffect, useRef, useState } from 'react';
import type { components, paths } from '@beauty/api-client';
import { api, ApiError, apiResponse } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatDay, formatPrice, todayIn } from '@/lib/time';
import { firstRefundDay, refundAmounts, returnRows } from '../../../shared/orderReturns';
import { useSalonTag } from '../Session';
import { FieldError, RetryBox } from '../ui';
import { orderReturnWords } from './orderReturnWords';
import type { ShippingOrder } from './ShippingOrderRow';

type Returns = components['schemas']['OrderReturns'];
type Claim = components['schemas']['OrderReturn'];
type Action =
  paths['/v1/organizations/{orgId}/locations/{locationId}/shop/orders/{orderId}/returns/{returnId}/status']['post']['requestBody']['content']['application/json'];

/**
 * N51: returns and complaints beside the orders. The name and the contacts come from the list of
 * orders, where the server has left out what this person may not see.
 */
export function OrderReturns({
  base,
  open,
  orders,
}: {
  base: string;
  open: boolean;
  orders: ShippingOrder[] | null;
}) {
  const { t, locale } = useI18n();
  const w =
    orderReturnWords[locale in orderReturnWords ? (locale as keyof typeof orderReturnWords) : 'en'];
  const [rows, setRows] = useState<Returns[]>([]);
  const [failure, setFailure] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    api<{ orders: Returns[] }>(`${base}/shop/returns`)
      .then((result) => {
        if (!current) return;
        setRows(result.orders);
        setFailure('');
      })
      .catch((error) => {
        if (current) setFailure(errorText(t, error));
      });
    return () => {
      current = false;
    };
  }, [base, t, revision]);
  const reload = () => setRevision((n) => n + 1);

  const shown = returnRows(rows, open);
  if (!shown.length && !failure) return null;
  return (
    <section className="card shop-list" aria-labelledby="order-returns-title">
      <h2 id="order-returns-title" style={{ padding: '12px 12px 0', margin: 0 }}>
        {w.title}
        {open && shown.length ? <span className="muted"> {shown.length}</span> : null}
      </h2>
      {failure ? <RetryBox onRetry={reload}>{failure}</RetryBox> : null}
      <ul className="shop-rows" aria-labelledby="order-returns-title">
        {shown.map(({ order, claim }) => (
          <ReturnRow
            key={claim.id + claim.status}
            base={base}
            order={order}
            claim={claim}
            buyer={orders?.find((row) => row.id === order.orderId)}
            onChanged={reload}
          />
        ))}
      </ul>
    </section>
  );
}

function ReturnRow({
  base,
  order,
  claim,
  buyer,
  onChanged,
}: {
  base: string;
  order: Returns;
  claim: Claim;
  buyer?: ShippingOrder;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const w =
    orderReturnWords[locale in orderReturnWords ? (locale as keyof typeof orderReturnWords) : 'en'];
  const tag = useSalonTag();
  const [form, setForm] = useState<'reject' | 'receive' | 'refund' | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const money = (grosze: number) => formatPrice(grosze, order.currency, tag);
  const paid = order.status === 'delivered';
  const today = todayIn(order.timezone);
  const { most, offered } = refundAmounts(order, claim);
  const name = (id: string) => order.items.find((item) => item.orderItemId === id)?.name ?? '—';
  const errorId = `return-${claim.id}-error`;
  const status = {
    submitted: w.submitted,
    accepted: w.accepted,
    received: paid ? w.received : w.returned,
    refunded: fill(w.refunded, {
      amount: money(claim.refundGrosze ?? 0),
      date: claim.refundDate ? formatDay(claim.refundDate.slice(0, 10), tag, { short: true }) : '',
    }),
    rejected: w.rejected,
  }[claim.status];

  async function decide(body: Action) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure('');
    try {
      await api<Claim>(`${base}/shop/orders/${order.orderId}/returns/${claim.id}/status`, {
        method: 'POST',
        body,
      });
      onChanged();
    } catch (error) {
      const stale = error instanceof ApiError && error.code === 'INVALID_RETURN';
      setFailure(stale ? w.changed : errorText(t, error));
      if (stale) onChanged();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function show(next: typeof form) {
    setForm(next);
    setFailure('');
  }
  const back = (
    <button type="button" className="link-btn small" disabled={busy} onClick={() => show(null)}>
      {t.shipping.back}
    </button>
  );

  return (
    <li className="order-row" data-testid="order-return">
      <div className="order-row__main">
        <strong>{w[claim.kind]}</strong>
        <span className="small muted">
          {['#' + order.orderId.slice(0, 8).toUpperCase(), buyer?.name, buyer?.phone, buyer?.email]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {claim.items.map((line) => (
          <span key={line.orderItemId}>
            {name(line.orderItemId)} × {line.quantity}
          </span>
        ))}
        {claim.description ? (
          <span style={{ whiteSpace: 'pre-wrap' }}>{claim.description}</span>
        ) : null}
        {claim.rejectionReason ? (
          <span className="small">
            {w.reason}: {claim.rejectionReason}
          </span>
        ) : null}
        {claim.photoSlots.length ? (
          <span className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {claim.photoSlots.map((slot) => (
              <ReturnPhoto
                key={slot}
                path={`${base}/shop/orders/${order.orderId}/returns/${claim.id}/photos/${slot}`}
                label={fill(w.photo, { n: String(slot) })}
                failed={w.photoError}
              />
            ))}
          </span>
        ) : null}
      </div>
      <span className={`status-pill${claim.status === 'refunded' ? ' status-pill--salon' : ''}`}>
        {status}
      </span>
      {claim.status === 'received' && !paid ? (
        <span className="small muted">{w.unpaid}</span>
      ) : null}
      {!form && ['submitted', 'accepted', 'received'].includes(claim.status) ? (
        <div className="row order-row__actions">
          {claim.status === 'submitted' ? (
            <button
              type="button"
              className="btn btn--small"
              disabled={busy}
              onClick={() => void decide({ status: 'accepted' })}
            >
              {w.accept}
            </button>
          ) : null}
          {claim.status === 'accepted' ? (
            <button type="button" className="btn btn--small" onClick={() => show('receive')}>
              {w.arrived}
            </button>
          ) : null}
          {claim.status === 'received' && paid ? (
            <button type="button" className="btn btn--small" onClick={() => show('refund')}>
              {w.refund}
            </button>
          ) : null}
          {claim.status !== 'received' ? (
            <button
              type="button"
              className="link-btn small"
              disabled={busy}
              onClick={() => show('reject')}
            >
              {w.reject}
            </button>
          ) : null}
        </div>
      ) : null}
      {form ? (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            if (form === 'reject')
              void decide({
                status: 'rejected',
                rejectionReason: String(data.get('reason')).trim(),
              });
            else if (form === 'receive')
              void decide({
                status: 'received',
                resellable: claim.items
                  .map(({ orderItemId }) => ({
                    orderItemId,
                    quantity: Number(data.get(orderItemId)),
                  }))
                  .filter((line) => line.quantity > 0),
              });
            else
              void decide({
                status: 'refunded',
                refundDate: String(data.get('day')),
                refundGrosze: Math.round(Number(data.get('amount')) * 100),
              });
          }}
        >
          {form === 'reject' ? (
            <label className="field">
              {w.reason}
              <textarea
                name="reason"
                required
                maxLength={2000}
                rows={3}
                disabled={busy}
                aria-describedby={errorId + '-hint'}
                onInput={(event) => {
                  const field = event.currentTarget;
                  field.setCustomValidity(field.value.trim() ? '' : w.reason);
                }}
              />
              <span id={errorId + '-hint'} className="small muted">
                {w.reasonHint}
              </span>
            </label>
          ) : null}
          {form === 'receive' ? (
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend>{w.resale}</legend>
              {claim.items.map((line) => (
                <label className="field" key={line.orderItemId}>
                  {name(line.orderItemId)} (0–{line.quantity})
                  <input
                    name={line.orderItemId}
                    type="number"
                    inputMode="numeric"
                    required
                    min={0}
                    max={line.quantity}
                    step={1}
                    defaultValue={0}
                    disabled={busy}
                  />
                </label>
              ))}
              <span className="small muted">{w.resaleHint}</span>
            </fieldset>
          ) : null}
          {form === 'refund' ? (
            <>
              <label className="field">
                {w.amount}
                <input
                  name="amount"
                  type="number"
                  inputMode="decimal"
                  required
                  min={0.01}
                  max={most / 100}
                  step={0.01}
                  defaultValue={offered / 100}
                  disabled={busy}
                  aria-describedby={errorId + '-most'}
                />
                <span id={errorId + '-most'} className="small muted">
                  {fill(w.badAmount, { amount: money(most) })}
                </span>
              </label>
              <label className="field">
                {w.day}
                <input
                  name="day"
                  type="date"
                  required
                  min={firstRefundDay(order) ?? undefined}
                  max={today}
                  defaultValue={today}
                  disabled={busy}
                />
              </label>
              <span className="small muted">{w.refundHint}</span>
            </>
          ) : null}
          <div className="row order-row__actions">
            <button className="btn btn--small" disabled={busy}>
              {form === 'reject' ? w.reject : form === 'receive' ? w.arrived : w.refund}
            </button>
            {back}
          </div>
        </form>
      ) : null}
      <FieldError id={errorId} text={failure} />
    </li>
  );
}

/** A private photo: read with the session, never by its address alone. */
function ReturnPhoto({ path, label, failed }: { path: string; label: string; failed: string }) {
  const [url, setUrl] = useState<string>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let current = true;
    let made = '';
    apiResponse(path)
      .then((response) => response.blob())
      .then((photo) => {
        if (!current) return;
        made = URL.createObjectURL(photo);
        setUrl(made);
      })
      .catch(() => {
        if (current) setBroken(true);
      });
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path]);
  if (broken) return <span className="small muted">{failed}</span>;
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={label}>
      <img
        src={url}
        alt={label}
        width={84}
        height={84}
        style={{ objectFit: 'cover', borderRadius: 10 }}
      />
    </a>
  );
}
