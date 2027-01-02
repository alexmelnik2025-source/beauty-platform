'use client';

import { Fragment, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import { orderText } from '@/lib/to-order';
import type { Product, StockOrders } from '@/lib/types';
import {
  draftOf,
  orderedProducts,
  orderRequest,
  perWeek,
  startEdit,
  supplierKey,
  whyOrder,
  withTerms,
  type OrderEdit,
  type orderSuppliers,
  type SentOrder,
} from '../../../shared/orderDraft';
import { orderWords } from '../../../shared/orderWords';
import { useSalonTag, useSession } from '../Session';
import { FieldError } from '../ui';

export const sentOn = (order: Pick<SentOrder, 'sentAt'>, tag: string) =>
  new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short' }).format(new Date(order.sentAt!));

/**
 * N75 "Zamówienie", as in the app: what to order from each supplier and why, a saved draft, and
 * what is on the way. Nothing is bought or sent from here.
 */
export function OrderPanel({
  base,
  suppliers,
  sold30,
  book,
  edits,
  onEdits,
  onBook,
  onReceive,
}: {
  base: string;
  suppliers: ReturnType<typeof orderSuppliers<Product>>;
  sold30: ReadonlyMap<string, number>;
  book: StockOrders;
  edits: Record<string, OrderEdit>;
  onEdits: (edits: Record<string, OrderEdit>) => void;
  onBook: (book: StockOrders) => void;
  onReceive: (order: SentOrder) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.products;
  const w = orderWords[locale];
  const tag = useSalonTag();
  const { currency } = useSession().location;
  const [chosen, setChosen] = useState('');
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const offered = useMemo(
    () => suppliers.filter((x) => all || x.count > 0 || x.open),
    [suppliers, all],
  );
  const current =
    offered.find((x) => x.key === chosen) ??
    offered[0] ??
    suppliers.find((x) => x.key) ??
    suppliers[0];
  if (!current) return null;
  const { key, plan } = current;
  const edit = edits[key] ?? startEdit(book, key);
  const draft = draftOf(book, key);
  const sent = book.orders.filter((x) => x.status === 'sent' && supplierKey(x.supplier) === key);
  const lines = plan.lines.filter((x) => all || x.listed);
  const pieces = (n: number) => fill(p.orderPieces, { n: String(n) });
  const range = (min: number, max: number) => fill(w.range, { min: String(min), max: String(max) });
  const quiet = () => {
    setSaid('');
    setError('');
  };
  const change = (next: OrderEdit) => {
    quiet();
    onEdits({ ...edits, [key]: next });
  };
  const forget = () =>
    onEdits(Object.fromEntries(Object.entries(edits).filter(([k]) => k !== key)));

  async function run(action: () => Promise<StockOrders>, done = '') {
    setBusy(true);
    quiet();
    setAsking(null);
    try {
      onBook(await action());
      setSaid(done);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'STOCK_ORDER_CHANGED') {
        // Somebody else was faster: their numbers are shown, nothing is overwritten.
        setError(w.changed);
        await api<StockOrders>(`${base}/stock-orders`).then(
          (next) => {
            forget();
            onBook(next);
          },
          () => undefined,
        );
      } else setError(errorText(t, cause));
    } finally {
      setBusy(false);
    }
  }
  const post = (id: string, what: 'sent' | 'close', body: object = {}) =>
    api<StockOrders>(`${base}/stock-orders/${id}/${what}`, { method: 'POST', body });
  const save = async () => {
    const next = await api<StockOrders>(`${base}/stock-orders/draft`, {
      method: 'PUT',
      body: orderRequest(plan, edit, current.name),
    });
    forget();
    return next;
  };
  const markSent = async () => {
    const saved = await save();
    onBook(saved);
    const mine = draftOf(saved, key)!;
    return post(mine.id, 'sent', { version: mine.version });
  };
  const copy = async () => {
    quiet();
    const ordered = orderedProducts([plan]);
    try {
      await navigator.clipboard.writeText(
        orderText(
          ordered.products,
          sold30,
          { title: p.orderTitle, noSupplier: p.toOrderNoSupplier, pieces: p.orderPieces },
          ordered.pieces,
        ),
      );
      setSaid(p.orderCopied);
    } catch {
      setError(p.orderCopyFailed);
    }
  };
  /** "Na pewno?" next to the button itself. */
  const closing = (id: string, label: string, question: string) =>
    asking === id ? (
      <span role="group" aria-label={question}>
        {question}{' '}
        <button
          type="button"
          className="btn btn--small"
          disabled={busy}
          onClick={() => void run(() => post(id, 'close'))}
        >
          {label}
        </button>{' '}
        <button type="button" className="btn btn--quiet btn--small" onClick={() => setAsking(null)}>
          {t.common.cancel}
        </button>
      </span>
    ) : (
      <button
        type="button"
        className="btn btn--quiet btn--small"
        disabled={busy}
        onClick={() => setAsking(id)}
      >
        {label}
      </button>
    );
  const number = (
    id: string,
    label: string,
    value: string,
    wrong: string | undefined,
    onChange: (text: string) => void,
    name = '',
  ) => (
    <label htmlFor={id} className="field" style={{ flex: '0 1 10rem' }}>
      <span>{label}</span>
      <input
        id={id}
        inputMode="numeric"
        maxLength={6}
        readOnly={busy}
        aria-label={name ? `${label} — ${name}` : label}
        aria-invalid={wrong ? true : undefined}
        aria-describedby={wrong ? `${id}-error` : undefined}
        placeholder="—"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <FieldError id={`${id}-error`} text={wrong} />
    </label>
  );

  return (
    <div data-testid="order-card" style={{ maxWidth: 720 }}>
      {offered.length > 1 || current.name ? (
        <p role="group" aria-label={p.supplier}>
          {(offered.length ? offered : [current]).map((x) => (
            <Fragment key={x.key}>
              <button
                type="button"
                className={`btn btn--small${x.key === key ? '' : ' btn--quiet'}`}
                aria-pressed={x.key === key}
                onClick={() => {
                  setChosen(x.key);
                  setAsking(null);
                  quiet();
                }}
              >
                {(x.name || p.toOrderNoSupplier) + (x.count ? ` · ${x.count}` : '')}
              </button>{' '}
            </Fragment>
          ))}
        </p>
      ) : null}
      {lines.length ? (
        <ul className="commission-list">
          {lines.map((line) => {
            const { product: x, suggested, onWay } = line;
            const sub = [
              ...(x.stockQuantity === null ? [] : [fill(w.left, { n: String(x.stockQuantity) })]),
              ...(line.gone ? [fill(w.pace, { n: perWeek(line.gone) })] : []),
              ...(onWay ? [fill(w.way, { n: String(onWay) })] : []),
              ...(onWay && !suggested ? [w.enough] : []),
            ].join(' · ');
            return (
              <li key={x.id} className="commission-row" data-testid="order-line">
                <span style={{ flex: '1 1 14rem' }}>
                  <strong>{x.name}</strong>
                  <br />
                  <span className="small muted">{sub}</span>
                  {x.stockQuantity !== null ? (
                    <details>
                      <summary className="small">{fill(w.why, { n: String(suggested) })}</summary>
                      <span className="small muted">{whyOrder(line, plan, w)}</span>
                    </details>
                  ) : null}
                </span>
                {number(
                  `order-pack-${x.id}`,
                  w.pack,
                  line.packText,
                  line.packWrong ? range(1, 100_000) : undefined,
                  (text) => change(withTerms(edit, plan, {}, { productId: x.id, text })),
                  x.name,
                )}
                {number(
                  `order-quantity-${x.id}`,
                  w.quantity,
                  line.text,
                  line.quantity === undefined ? range(0, 100_000) : undefined,
                  (text) => change({ ...edit, pieces: { ...edit.pieces, [x.id]: text } }),
                  x.name,
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {!all && plan.lines.length > lines.length ? (
        <p>
          <button type="button" className="btn btn--quiet btn--small" onClick={() => setAll(true)}>
            {w.showAll}
          </button>
        </p>
      ) : null}
      {lines.length ? (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: 12 }}>
            {number(
              'order-lead',
              w.lead,
              edit.lead,
              plan.lead === undefined ? range(0, 365) : undefined,
              (lead) => change(withTerms(edit, plan, { lead })),
            )}
            {number(
              'order-reserve',
              w.reserve,
              edit.reserve,
              plan.reserve === undefined ? range(0, 52) : undefined,
              (reserve) => change(withTerms(edit, plan, { reserve })),
            )}
          </div>
          <p data-testid="order-total">
            <strong>
              {w.total}: {pieces(plan.pieces)}
              {plan.totalGrosze ? ` · ${formatPrice(plan.totalGrosze, currency, tag)}` : ''}
            </strong>
            <br />
            <span className="small muted">
              {w.prices}
              {plan.withoutPrice ? ` · ${fill(w.noPrice, { n: String(plan.withoutPrice) })}` : ''}
            </span>
          </p>
          <p className="small muted">{w.note}</p>
          <p style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--small"
              disabled={busy || plan.wrong}
              onClick={() => void run(save, w.saved)}
            >
              {w.save}
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={busy || plan.wrong || !plan.pieces}
              onClick={() => void copy()}
            >
              {w.share}
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={busy || plan.wrong || !plan.pieces}
              onClick={() => void run(markSent)}
            >
              {w.send}
            </button>
          </p>
        </>
      ) : null}
      {draft ? <p>{closing(draft.id, w.remove, `${w.remove}?`)}</p> : null}
      <p className="small" role="status">
        {said}
      </p>
      <FieldError id="order-error" text={error} />
      {sent.map((order) => {
        const ordered = order.items.reduce((sum, x) => sum + x.quantity, 0);
        const came = order.items.reduce((sum, x) => sum + Math.min(x.received, x.quantity), 0);
        return (
          <div key={order.id} data-testid="order-sent">
            <strong>{fill(w.orderOf, { date: sentOn(order, tag) })}</strong>{' '}
            <span className="small muted">
              {fill(w.way, { n: String(ordered - came) })} ·{' '}
              {fill(w.came, { n: String(came), all: String(ordered) })}
            </span>
            <ul className="small">
              {order.items.map((x, i) => (
                <li key={i}>
                  {x.name} — {x.received ? `${x.received} / ${x.quantity}` : pieces(x.quantity)}
                </li>
              ))}
            </ul>
            <p style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn--small"
                disabled={busy}
                onClick={() => onReceive(order)}
              >
                {w.receive}
              </button>
              {closing(order.id, w.rest, w.restAsk)}
            </p>
          </div>
        );
      })}
    </div>
  );
}
