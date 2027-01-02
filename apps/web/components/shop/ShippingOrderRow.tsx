'use client';

import { useRef, useState } from 'react';
import type { components } from '@beauty/api-client';
import { useI18n } from '@/lib/i18n';
import { addDays, formatDay, formatPrice, toLocal, todayIn } from '@/lib/time';
import { useSession, useSalonTag } from '../Session';
import type { PaymentMethod } from '@/lib/types';
import { PaymentMethodPicker } from '../calendar/PaymentMethodPicker';
import { FieldError } from '../ui';
import { taxLabel } from '@/lib/sales-tax';
import { clockText } from '@/lib/us';

export type ShippingOrder = components['schemas']['ShippingOrder'];

export type ShippingChange = {
  status: Exclude<ShippingOrder['status'], 'new'>;
  pickupPaymentMethod?: PaymentMethod;
  carrier?: string;
  trackingNumber?: string;
  /** USA, a pickup handed over: the sum with sales tax on the screen. */
  totalGrosze?: number;
};

/** Still to be handed over or delivered. */
export const isOpenOrder = (o: Pick<ShippingOrder, 'status'>) =>
  o.status !== 'delivered' && o.status !== 'cancelled';

const MINUTES: Record<string, string> = { ru: 'мин', uk: 'хв' };

export function ShippingOrderRow({
  order,
  busy,
  error,
  clearError,
  onChange,
}: {
  order: ShippingOrder;
  busy: boolean;
  error: string;
  clearError: () => void;
  onChange: (body: ShippingChange) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const s = t.shipping;
  const o = t.shopOrders;
  const { timezone, country } = useSession().location;
  const [form, setForm] = useState<'ship' | 'cancel' | null>(null);
  const [carrier, setCarrier] = useState(country === 'US' ? 'other' : 'inpost');
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [number, setNumber] = useState('');
  const lock = useRef(false);
  const status = order.status;
  const pickup = !!order.pickupAt;
  const closed = !isOpenOrder(order);
  // A pickup is handed over at the salon, never sent.
  const deliverable = status === (pickup ? 'accepted' : 'shipped');
  const statusText = !pickup
    ? s[status]
    : status === 'accepted'
      ? o.atSalon.ready
      : status === 'delivered'
        ? o.handed
        : status === 'cancelled'
          ? o.cancelled
          : s[status];
  const carriers: Record<string, string> = {
    inpost: 'InPost',
    dpd: 'DPD',
    poczta_polska: 'Poczta Polska',
    other: s.other,
  };

  function pickupTime(at: string) {
    const zone = order.pickupTimezone ?? timezone;
    const { date, time } = toLocal(at, zone);
    const today = todayIn(zone);
    const day =
      date === today
        ? t.profile.today
        : date === addDays(today, 1)
          ? t.profile.tomorrow
          : formatDay(date, tag, { short: true });
    return `${day}, ${clockText(time, tag)}${closed ? '' : ` (±15\u00a0${MINUTES[locale] ?? 'min'})`}`;
  }

  async function change(next: ShippingChange['status']) {
    if (lock.current || (pickup && next === 'delivered' && !method)) return;
    lock.current = true;
    try {
      const changed = await onChange({
        status: next,
        ...(pickup && next === 'delivered' && method && { pickupPaymentMethod: method }),
        ...(next === 'shipped' && { carrier, trackingNumber: number.trim() }),
        ...(next === 'delivered' && order.salesTax && { totalGrosze: order.salesTax.totalGrosze }),
      });
      if (changed) setForm(null);
    } finally {
      lock.current = false;
    }
  }
  return (
    <li className="order-row" data-testid="shipping-order">
      <div className="order-row__main">
        <strong>
          {order.name} · {pickup ? o.atSalon.label : s.title}
        </strong>
        {order.items.map((item, i) => (
          <span key={item.productId ?? i}>
            {item.name} × {item.quantity}
          </span>
        ))}
        {order.pickupAt ? (
          <>
            <span>
              {o.atSalon.when}: {pickupTime(order.pickupAt)}
            </span>
            <span className="small muted">
              {['#' + order.id.slice(0, 8).toUpperCase(), order.email].filter(Boolean).join(' · ')}
            </span>
            <span className="small muted">
              {pickup && status === 'delivered'
                ? t.appointment.paymentMethods[order.pickupPaymentMethod ?? 'other']
                : o.atSalon.payment}
            </span>
            {order.salesTax?.taxGrosze ? (
              <span className="small muted">
                {taxLabel(order.salesTax.percent, tag, locale)}:{' '}
                {formatPrice(order.salesTax.taxGrosze, order.currency, tag)}
              </span>
            ) : null}
          </>
        ) : (
          <span>{[order.street, order.postalCode, order.city].filter(Boolean).join(' ')}</span>
        )}
        {order.trackingNumber && (
          <span>
            {order.carrier && carriers[order.carrier]} · {order.trackingNumber}
          </span>
        )}
      </div>
      <span className="shop-row__price">
        {formatPrice(order.salesTax?.totalGrosze ?? order.totalGrosze, order.currency, tag)}
      </span>
      <span
        className={`status-pill${pickup && status === 'delivered' ? ' status-pill--salon' : ''}`}
      >
        {statusText}
      </span>
      {!closed && (
        <div className="stack" style={{ gridColumn: '1 / -1' }}>
          {!form && pickup && deliverable && (
            <PaymentMethodPicker value={method} onChange={setMethod} disabled={busy} />
          )}
          {!form && (
            <div className="row order-row__actions">
              {status === 'new' && (
                <button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() => void change('accepted')}
                >
                  {pickup ? o.atSalon.ready : s.accept}
                </button>
              )}
              {status === 'accepted' && !pickup && (
                <button
                  className="btn btn--small"
                  disabled={busy}
                  onClick={() => {
                    setForm('ship');
                    clearError();
                  }}
                >
                  {s.ship}
                </button>
              )}
              {deliverable && (
                <button
                  className="btn btn--small"
                  disabled={busy || (pickup && !method)}
                  onClick={() => void change('delivered')}
                >
                  {pickup ? o.atSalon.handOver : s.deliver}
                </button>
              )}
              <button
                className="link-btn small"
                disabled={busy}
                onClick={() => {
                  setForm('cancel');
                  clearError();
                }}
              >
                {pickup ? o.atSalon.cancel : s.cancel}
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
                  {Object.entries(carriers)
                    // The named ones carry parcels in Poland.
                    .filter(([v]) => country !== 'US' || v === 'other')
                    .map(([v, label]) => (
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
                {pickup ? o.atSalon.cancel : s.cancel}
              </button>
            </>
          )}
          {form && (
            <button
              className="link-btn small"
              disabled={busy}
              onClick={() => {
                setForm(null);
                clearError();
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
