'use client';

import { can } from '@/lib/access';
import { useSession, useSalonTag } from '../Session';
import {
  isOpenOrder,
  ShippingOrderRow,
  type ShippingOrder,
  type ShippingChange,
} from './ShippingOrderRow';
import { OrderReturns } from './OrderReturns';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatDay, formatPrice } from '@/lib/time';
import type { ShopOrders } from '@/lib/types';
import { ErrorBox, FieldError, Spinner } from '../ui';

type Tab = 'open' | 'done';
type Order = ShopOrders['orders'][number];

/**
 * Fix 3 (28.11.2026): "Mój sklep" → "Zamówienia" — every product clients put aside or ordered for a
 * visit, in one list instead of visit by visit. "Do wydania": what still waits; "Wydane i
 * anulowane": the last 30 days. The actions are those of "Do wydania klientowi" in the visit card
 * (`VisitToHand`): "Wydaj i dolicz" once the visit is marked "came" (else a quiet "Otwórz wizytę"
 * to the calendar day), "Anuluj rezerwację" (after "Anulować rezerwację…?"). The server decides what each member sees and may do.
 */
export function ShopOrdersSection({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const o = t.shopOrders;
  const [tab, setTab] = useState<Tab>('open');
  const showShipping = can(useSession(), 'manageShop');
  const [shipping, setShipping] = useState<ShippingOrder[] | null>(null);
  const [shippingError, setShippingError] = useState('');
  useEffect(() => {
    let current = true;
    setShipping(null);
    setShippingError('');
    if (showShipping) {
      api<{ orders: ShippingOrder[] }>(`${base}/shop/orders`)
        .then(({ orders }) => {
          if (current) setShipping(orders);
        })
        .catch((err) => {
          if (current) setShippingError(errorText(t, err));
        });
    }
    return () => {
      current = false;
    };
  }, [base, showShipping, t]);
  const visibleShipping = showShipping
    ? (shipping?.filter((r) => isOpenOrder(r) === (tab === 'open')) ?? [])
    : [];
  const tag = useSalonTag();
  const [data, setData] = useState<ShopOrders | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Owner's rule (errors where the action is): a refused action is said under its row. */
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setLoadError('');
    api<ShopOrders>(`${base}/shop/reservations?status=${tab}`)
      .then((result) => {
        if (current) setData(result);
      })
      .catch((err) => {
        if (current) setLoadError(errorText(t, err));
      });
    return () => {
      current = false;
    };
  }, [base, tab, t, revision]);

  // A filter change unmounts rows, but their requests can still be in flight.
  const [pending, setPending] = useState<string[]>([]);
  const [shippingFailures, setShippingFailures] = useState<Record<string, string>>({});

  function clearFailure(id: string) {
    setShippingFailures((errors) => ({ ...errors, [id]: '' }));
  }

  async function changeShipping(id: string, body: ShippingChange) {
    setPending((ids) => [...ids, id]);
    clearFailure(id);
    try {
      const updated = await api<ShippingOrder>(`${base}/shop/orders/${id}/status`, {
        method: 'POST',
        body,
      });
      setShipping((rows) => rows?.map((row) => (row.id === id ? updated : row)) ?? null);
      return true;
    } catch (err) {
      setShippingFailures((errors) => ({ ...errors, [id]: errorText(t, err) }));
      if (err instanceof ApiError && err.status === 409) {
        try {
          const { orders } = await api<{ orders: ShippingOrder[] }>(`${base}/shop/orders`);
          const latest = orders.find((row) => row.id === id);
          // Other rows may have changed since this refresh started.
          setShipping(
            (rows) => rows?.flatMap((row) => (row.id === id ? (latest ?? []) : row)) ?? null,
          );
        } catch (refreshError) {
          setShippingError(errorText(t, refreshError));
        }
      }
      return false;
    } finally {
      setPending((ids) => ids.filter((value) => value !== id));
    }
  }

  async function run(r: Order, action: 'hand-over' | 'cancel') {
    setBusy(true);
    setError(null);
    try {
      await api(`${base}/appointments/${r.appointmentId}/reservations/${r.id}/${action}`, {
        method: 'POST',
      });
    } catch (err) {
      setError({ id: r.id, text: errorText(t, err) });
    } finally {
      setData(null);
      setRevision((value) => value + 1);
      setBusy(false);
    }
  }

  const statusText = (r: Order) =>
    ({ reserved: o.reserved, handed: o.handed, cancelled: o.cancelled, expired: o.expired })[
      r.status
    ];
  const orders = data?.orders ?? [];
  // The row may be gone after the refresh (e.g. handed over elsewhere): then under the list.
  const lostError = error && !orders.some((r) => r.id === error.id) ? error.text : undefined;

  return (
    <section className="stack" aria-labelledby="shop-orders-title">
      {/* The front desk opens the orders without having the shop itself. */}
      {showShipping ? (
        <p className="small">
          <Link href={`/${locale}/app/shop`}>{o.back}</Link>
        </p>
      ) : null}
      <h1 id="shop-orders-title" style={{ overflowWrap: 'anywhere' }}>
        {o.title}
      </h1>
      {showShipping ? <OrderReturns base={base} open={tab === 'open'} orders={shipping} /> : null}
      <div className="card shop-list">
        <div className="shop-tools">
          <div className="shop-filters" role="group" aria-label={o.title}>
            {(['open', 'done'] as const).map((which) => (
              <button
                key={which}
                type="button"
                className="shop-filter"
                aria-pressed={tab === which}
                onClick={() => {
                  setError(null);
                  setShippingFailures({});
                  setTab(which);
                }}
              >
                {which === 'open' ? o.tabOpen : o.tabDone}
                {which === 'open' && data ? (
                  <>
                    {' '}
                    <span className="muted">
                      {data.openCount +
                        (showShipping ? (shipping?.filter(isOpenOrder).length ?? 0) : 0)}
                    </span>
                  </>
                ) : null}
              </button>
            ))}
          </div>
        </div>
        {loadError ? <ErrorBox>{loadError}</ErrorBox> : null}
        {!data && !loadError ? <Spinner /> : null}
        {shippingError && <ErrorBox>{shippingError}</ErrorBox>}
        {data && showShipping && !shipping && !shippingError && <Spinner />}
        {data &&
        (!showShipping || shipping) &&
        orders.length === 0 &&
        visibleShipping.length === 0 ? (
          <p className="small muted order-empty">{tab === 'open' ? o.emptyOpen : o.emptyDone}</p>
        ) : null}
        {orders.length > 0 || visibleShipping.length > 0 ? (
          <ul className="shop-rows" aria-label={tab === 'open' ? o.tabOpen : o.tabDone}>
            {visibleShipping.map((order) => (
              <ShippingOrderRow
                key={order.id + order.status}
                order={order}
                busy={pending.includes(order.id)}
                onChange={(body) => changeShipping(order.id, body)}
                error={shippingFailures[order.id] ?? ''}
                clearError={() => clearFailure(order.id)}
              />
            ))}
            {orders.map((r) => {
              const money = (n: number) => formatPrice(n, data!.currency, tag);
              const errorId = `order-${r.id}-error`;
              const described = error?.id === r.id ? errorId : undefined;
              return (
                <li key={r.id} className="order-row" data-testid="shop-order">
                  <div className="order-row__main">
                    <strong>
                      {r.clientName ?? o.noClient}
                      {r.clientPhone ? (
                        <span className="small muted"> · {r.clientPhone}</span>
                      ) : null}
                    </strong>
                    <span>
                      {r.name}
                      {r.quantity > 1 ? ` × ${r.quantity}` : null}
                      {r.afterVisitPickup ? (
                        <span className="small muted"> · {o.pickup}</span>
                      ) : null}
                    </span>
                    <span className="small muted">
                      {fill(o.visit, {
                        date: formatDay(r.visitDate, tag, { short: true }),
                        time: r.visitTime,
                        staff: r.staffName,
                      })}
                    </span>
                  </div>
                  <span className="shop-row__price">{money(r.totalGrosze)}</span>
                  <span
                    className={`status-pill${r.status === 'handed' ? ' status-pill--salon' : ''}`}
                  >
                    {statusText(r)}
                  </span>
                  {r.status === 'reserved' ? (
                    <span className="row order-row__actions">
                      {r.canHandOver ? (
                        <button
                          type="button"
                          className="btn btn--small"
                          disabled={busy}
                          aria-label={`${o.handOver} — ${r.name}`}
                          aria-describedby={described}
                          onClick={() => void run(r, 'hand-over')}
                        >
                          {o.handOver}
                        </button>
                      ) : (
                        <Link
                          className="small"
                          href={`/${locale}/app/calendar?date=${r.visitDate}`}
                        >
                          {o.openVisit}
                        </Link>
                      )}
                      {r.canCancel ? (
                        <button
                          type="button"
                          className="link-btn small"
                          disabled={busy}
                          aria-label={`${o.cancel} — ${r.name}`}
                          aria-describedby={described}
                          onClick={() => {
                            // Phone check 08.12 (W5): the same question as "Do wydania klientowi"
                            // in the visit card — nothing is cancelled by a stray tap.
                            if (window.confirm(fill(t.products.toHandCancelAsk, { name: r.name })))
                              void run(r, 'cancel');
                          }}
                        >
                          {o.cancel}
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                  <FieldError id={errorId} text={error?.id === r.id ? error.text : undefined} />
                </li>
              );
            })}
          </ul>
        ) : null}
        {Object.entries(shippingFailures).map(([id, text]) =>
          text && !visibleShipping.some((row) => row.id === id) ? (
            <FieldError key={id} id={`shipping-${id}-error`} text={text} />
          ) : null,
        )}
        <FieldError id="shop-orders-error" text={lostError} />
      </div>
    </section>
  );
}
