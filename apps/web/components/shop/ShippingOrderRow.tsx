'use client';

import { useRef, useState } from 'react';
import type { components } from '@beauty/api-client';
import { api } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import { FieldError } from '../ui';

export type ShippingOrder = components['schemas']['ShippingOrder'];

export function ShippingOrderRow({
  base,
  order,
  onChanged,
}: {
  base: string;
  order: ShippingOrder;
  onChanged: (order: ShippingOrder) => void;
}) {
  const { t, locale } = useI18n();
  const s = t.shipping;
  const [form, setForm] = useState<'ship' | 'cancel' | null>(null);
  const [carrier, setCarrier] = useState('inpost');
  const [number, setNumber] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const status = order.status;
  // A pickup is handed over at the salon, never sent.
  const deliverable = status === (order.pickupAt ? 'accepted' : 'shipped');
  const carriers: Record<string, string> = {
    inpost: 'InPost',
    dpd: 'DPD',
    poczta_polska: 'Poczta Polska',
    other: s.other,
  };

  async function change(next: Exclude<ShippingOrder['status'], 'new'>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const updated = await api<ShippingOrder>(`${base}/shop/orders/${order.id}/status`, {
        method: 'POST',
        body: {
          status: next,
          ...(next === 'shipped' && { carrier, trackingNumber: number.trim() }),
        },
      });
      setForm(null);
      onChanged(updated);
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <li className="order-row" data-testid="shipping-order" style={{ overflowWrap: 'anywhere' }}>
      <div className="order-row__main">
        <strong>
          {order.name} · {s.title}
        </strong>
        {order.items.map((item, i) => (
          <span key={item.productId ?? i}>
            {item.name} × {item.quantity}
          </span>
        ))}
        <span>{[order.street, order.postalCode, order.city].filter(Boolean).join(' ')}</span>
        {order.trackingNumber && (
          <span>
            {order.carrier && carriers[order.carrier]} · {order.trackingNumber}
          </span>
        )}
      </div>
      <span className="shop-row__price">
        {formatPrice(order.totalGrosze, order.currency, LOCALE_TAGS[locale])}
      </span>
      <span className="status-pill">{s[status]}</span>
      {status !== 'cancelled' && status !== 'delivered' && (
        <div className="stack" style={{ gridColumn: '1 / -1' }}>
          {!form && (
            <div className="row order-row__actions">
              {status === 'new' && (
                <button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() => void change('accepted')}
                >
                  {s.accept}
                </button>
              )}
              {status === 'accepted' && !order.pickupAt && (
                <button
                  className="btn btn--small"
                  onClick={() => {
                    setForm('ship');
                    setError('');
                  }}
                >
                  {s.ship}
                </button>
              )}
              {deliverable && (
                <button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() => void change('delivered')}
                >
                  {order.pickupAt ? t.shopOrders.handed : s.deliver}
                </button>
              )}
              <button
                className="link-btn small"
                disabled={busy}
                onClick={() => {
                  setForm('cancel');
                  setError('');
                }}
              >
                {s.cancel}
              </button>
            </div>
          )}
          {form === 'ship' && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void change('shipped');
              }}
            >
              <label className="field">
                {s.carrier}
                <select
                  disabled={busy}
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                >
                  {Object.entries(carriers).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                {s.tracking}
                <input
                  required
                  pattern=".*\S.*"
                  maxLength={100}
                  disabled={busy}
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                />
              </label>
              <button className="btn btn--small" disabled={busy}>
                {s.ship}
              </button>
            </form>
          )}
          {form === 'cancel' && (
            <>
              <span>{s.confirm}</span>
              <button
                className="btn btn--small"
                disabled={busy}
                onClick={() => void change('cancelled')}
              >
                {s.cancel}
              </button>
            </>
          )}
          {form && (
            <button
              className="link-btn small"
              disabled={busy}
              onClick={() => {
                setForm(null);
                setError('');
              }}
            >
              {s.back}
            </button>
          )}
        </div>
      )}
      <FieldError id={`shipping-${order.id}-error`} text={error} />
    </li>
  );
}
