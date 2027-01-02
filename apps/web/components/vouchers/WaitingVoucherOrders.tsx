'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession, useSalonTag, useClock } from '@/components/Session';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { useSubmitLock } from '@/lib/submit-lock';
import { formatDay, formatPrice } from '@/lib/time';
import { offeredMethods, type GiftVoucherOrder, type GiftVoucherOrderList } from '@/lib/types';
import { ErrorBox, FieldError } from '../ui';
import { useVoucherPost } from './VisitVouchers';

const METHODS = ['cash', 'card', 'blik'] as const;

/**
 * Gift vouchers ordered in the client app that wait for payment, for owners, managers and the
 * people the owner lets sell vouchers. Nobody else sees anything here (the server answers 403).
 */
export function WaitingVoucherOrders({ onPaid }: { onPaid: () => void }) {
  const { t } = useI18n();
  const w = t.voucherOrders;
  const tag = useSalonTag();
  const clock = useClock();
  const { orgId, location } = useSession();
  const base = `/v1/organizations/${orgId}/locations/${location.id}/gift-voucher-orders`;
  const [orders, setOrders] = useState<GiftVoucherOrder[]>([]);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [method, setMethod] = useState<(typeof METHODS)[number] | null>(null);
  const [payError, setPayError] = useState('');
  const [info, setInfo] = useState('');
  const { busy, lock, unlock } = useSubmitLock();
  const post = useVoucherPost();
  const money = (n: number) => formatPrice(n, location.currency, tag);

  const reading = useRef(0);
  const load = useCallback(async () => {
    const request = ++reading.current;
    try {
      const next = await api<GiftVoucherOrderList>(base);
      if (request !== reading.current) return;
      setOrders(next.orders ?? []);
      setLoadError('');
    } catch (err) {
      const hidden = err instanceof ApiError && (err.status === 403 || err.status === 404);
      if (request === reading.current) setLoadError(hidden ? '' : errorText(t, err));
    }
  }, [base, t]);
  useEffect(() => {
    void load();
    return () => {
      reading.current++;
    };
  }, [load]);

  async function pay(order: GiftVoucherOrder) {
    if (!method) return setPayError(w.chooseMethod);
    if (!lock()) return;
    setPayError('');
    try {
      await post(`${base}/${order.id}/pay`, { paymentMethod: method });
      setInfo(fill(w.done, { amount: money(order.amountGrosze), name: order.clientName }));
      setOpen(null);
      setOrders((current) => current.filter((x) => x.id !== order.id));
      onPaid();
    } catch (err) {
      const closed = {
        VOUCHER_ORDER_PAID: w.alreadyPaid,
        VOUCHER_ORDER_CANCELLED: w.wasCancelled,
        VOUCHER_ORDER_EXPIRED: w.wasExpired,
      }[(err instanceof ApiError && err.code) || ''];
      const refused = err instanceof ApiError && err.status >= 400 && err.status < 500;
      setPayError(closed ?? (refused ? errorText(t, err) : w.notConfirmed));
    } finally {
      unlock();
    }
  }

  if (!orders.length && !info) return loadError ? <ErrorBox>{loadError}</ErrorBox> : null;
  const heading = fill(w.waiting, { n: String(orders.length) });
  return (
    <section className="section" aria-label={heading}>
      <h2>{heading}</h2>
      {info ? (
        <p className="note" role="status">
          {info}
        </p>
      ) : null}
      <ul className="list">
        {orders.map((order) => {
          const amount = money(order.amountGrosze);
          return (
            <li key={order.id} className="list-row">
              <span className="grow">
                <strong>
                  {w.item} · {amount}
                </strong>
                <span>{order.clientName}</span>
                <span className="small muted">
                  № {order.number} · {formatDay(order.date, tag, { short: true })},{' '}
                  {clock(order.time)} · {order.gift ? w.gift : w.self}
                </span>
              </span>
              {open === order.id ? (
                <span className="row" role="radiogroup" aria-label={w.method}>
                  {offeredMethods(METHODS, location.country).map((value) => (
                    <label key={value} className="row">
                      <input
                        type="radio"
                        name={`voucher-order-${order.id}`}
                        checked={method === value}
                        disabled={busy}
                        onChange={() => {
                          setMethod(value);
                          setPayError('');
                        }}
                      />
                      {t.appointment.paymentMethods[value]}
                    </label>
                  ))}
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={busy}
                    aria-describedby={payError ? `voucher-order-error-${order.id}` : undefined}
                    onClick={() => void pay(order)}
                  >
                    {fill(w.paid, { amount })}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={busy}
                  aria-label={`${w.take}: ${order.clientName}, ${amount}`}
                  onClick={() => {
                    setOpen(order.id);
                    setMethod(null);
                    setPayError('');
                    setInfo('');
                  }}
                >
                  {w.take}
                </button>
              )}
              {open === order.id ? (
                <FieldError id={`voucher-order-error-${order.id}`} text={payError} />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
