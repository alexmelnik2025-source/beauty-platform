'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { forOrder, orderQuantity } from '@/lib/to-order';
import type { Product, ProductList, StockDelivery } from '@/lib/types';
import { deliveryRequest, EMPTY_DELIVERY_TEXT } from '../../../shared/deliveryDetails';
import { missingPieces, type SentOrder } from '../../../shared/orderDraft';
import { orderWords } from '../../../shared/orderWords';
import { useSalonTag, useSession } from '../Session';
import { FieldError } from '../ui';
import { DeliveryDetails } from './DeliveryDetails';
import { sentOn } from './OrderPanel';

/** "" → null (nothing came), "12" → 12; anything else (0 too) → undefined (wrong). */
function parsePieces(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  return /^\d{1,6}$/.test(text) && Number(text) >= 1 && Number(text) <= 100_000
    ? Number(text)
    : undefined;
}

/** Task 670: the products of the sent list that the server's validation answer is about. */
function wrongProductsOf(err: unknown, sent: string[]): string[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  return (err.details as { path?: string }[]).flatMap((d) => {
    const m = /^items\.(\d+)(\.|$)/.exec(String(d.path ?? ''));
    const id = m ? sent[Number(m[1])] : undefined;
    return id ? [id] : [];
  });
}

/**
 * Task 476: "Przyjmij dostawę" — the whole order from the supplier on one screen: the pieces that
 * came for each product, added to the stock in one step (each a "Dostawa" in "Historia
 * magazynu"). The products to order start with the suggested numbers of "Tekst zamówienia"
 * (task 473), the others empty; with suppliers written, the list can show one supplier only.
 */
export function DeliveryPanel({
  base,
  products,
  held,
  sold30,
  orders,
  receive,
  onSaved,
}: {
  base: string;
  products: Product[];
  held: ReadonlyMap<string, number>;
  sold30: ReadonlyMap<string, number>;
  /** N75: what is on the way, and the order to start with. */
  orders?: readonly SentOrder[];
  receive?: string;
  onSaved: (result: StockDelivery) => void;
}) {
  const { t, locale } = useI18n();
  const w = orderWords[locale];
  const tag = useSalonTag();
  const p = t.products;
  const { currency } = useSession().location;
  const [text, setText] = useState(EMPTY_DELIVERY_TEXT);
  const active = products.filter((x) => x.active);
  const suggested = () =>
    Object.fromEntries(
      active
        .map((x) => forOrder(x, held))
        .map((x) => [
          x.id,
          x.lowStock || x.stockQuantity === 0
            ? String(orderQuantity(x, sold30.get(x.id) ?? 0))
            : '',
        ]),
    );
  const sentOrders = orders?.filter((x) => x.status === 'sent') ?? [];
  const missingOf = (id: string) => {
    const found = sentOrders.find((x) => x.id === id);
    return found ? missingPieces(found) : undefined;
  };
  const cameFrom = (id: string) =>
    Object.fromEntries([...(missingOf(id) ?? [])].map(([product, n]) => [product, String(n)]));
  const [orderId, setOrderId] = useState(receive ?? '');
  const [allRows, setAllRows] = useState(false);
  const [pieces, setPieces] = useState<Record<string, string>>(() =>
    receive ? cameFrom(receive) : suggested(),
  );
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Opened from the order above: the button does not seem dead.
    if (receive) box.current?.scrollIntoView({ block: 'start' });
  }, [receive]);
  const order = sentOrders.find((x) => x.id === orderId);
  const missing = order && missingPieces(order);
  /** "" = all suppliers. */
  const [supplier, setSupplier] = useState('');
  // Keep the previous stock for edits that would start a different receipt.
  const [pending, setPending] = useState(new Map<string, number | null>());
  const [conflicts, setConflicts] = useState<string[]>([]);
  const retry = useRef<{ signature: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Task 811 (owner's rule: errors where the action is): a refused "Przyjmij dostawę" is said
   * under that button at the bottom of the list, not above it; the typed pieces stay.
   */
  const [error, setError] = useState('');
  /**
   * Task 670 (owner's rule: errors at the field): the products whose number the server did not
   * take; a wrong number typed is said under its field at once. Editing the field clears it.
   */
  const [serverWrong, setServerWrong] = useState<string[]>([]);
  /** Task 710: "Przyjmij dostawę" pressed with no pieces typed — said under the first field. */
  const [empty, setEmpty] = useState(false);

  const suppliers = [
    ...new Map(
      active
        .filter((x) => x.supplier !== null)
        .map((x) => [x.supplier!.toLocaleLowerCase(), x.supplier!]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const shown = active.filter((x) =>
    order
      ? allRows || missing?.has(x.id) || pieces[x.id]
      : supplier === '' || x.supplier?.toLocaleLowerCase() === supplier.toLocaleLowerCase(),
  );
  const parsed = shown.map((x) => ({
    product: pending.has(x.id) ? { ...x, stockQuantity: pending.get(x.id) ?? null } : x,
    n: parsePieces(pieces[x.id] ?? ''),
  }));
  const items = parsed.flatMap(({ product, n }) =>
    typeof n === 'number' ? [{ productId: product.id, quantity: n }] : [],
  );
  const request = deliveryRequest(text, items, currency);
  const extra = {
    ...(order?.supplier ? { supplier: order.supplier } : {}),
    ...request.extra,
    ...(orderId ? { orderId } : {}),
  };
  const came = new Map(items.map((x) => [x.productId, x.quantity]));
  const lacks = (id: string) => Math.max(0, (missing?.get(id) ?? 0) - (came.get(id) ?? 0));
  const stillMissing = [...(missing?.keys() ?? [])].reduce((sum, id) => sum + lacks(id), 0);
  const emptyId = empty && items.length === 0 ? parsed[0]?.product.id : undefined;
  const bad = (id: string, value: number | null | undefined) =>
    value === undefined || conflicts.includes(id) || serverWrong.includes(id) || id === emptyId;
  const total = items.reduce((sum, i) => sum + i.quantity, 0);

  async function save() {
    // Task 710 (owner's rule: errors at the field): the button is not silently off — a wrong number
    // or no pieces at all sends the cursor to the field that says so.
    const first =
      parsed.find((r) => r.n === undefined || conflicts.includes(r.product.id)) ??
      (items.length === 0 ? parsed[0] : null);
    if (first) {
      if (items.length === 0 && first.n !== undefined) setEmpty(true);
      document.getElementById(`delivery-${first.product.id}`)?.focus();
      return;
    }
    if (request.wrong) {
      document
        .querySelector<HTMLInputElement>('[data-testid="delivery-details"] [aria-invalid="true"]')
        ?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setServerWrong([]);
    try {
      const { products: latest } = await api<ProductList>(base + '/products');
      const signature = JSON.stringify([base, request.items, extra]);
      const stock = new Map(latest.map((x) => [x.id, x]));
      const next = new Map(pending);
      const stale: string[] = [];
      for (const { productId } of items) {
        const product = stock.get(productId);
        const current = product?.stockQuantity ?? null;
        // A replay for an active product is safe even if the first POST already changed stock.
        const replay = retry.current?.signature === signature && product?.active;
        if (!replay && pending.has(productId) && current !== pending.get(productId))
          stale.push(productId);
        next.set(productId, current);
      }
      setPending(next);
      if (stale.length) {
        setConflicts([...conflicts, ...stale]);
        document.getElementById('delivery-' + stale[0])?.focus();
        return;
      }
      if (retry.current?.signature !== signature)
        retry.current = { signature, key: newIdempotencyKey() };
      onSaved(
        await api<StockDelivery>(`${base}/products/delivery`, {
          method: 'POST',
          idempotencyKey: retry.current.key,
          body: { items: request.items, ...extra },
        }),
      );
    } catch (err) {
      const ids = wrongProductsOf(
        err,
        items.map((i) => i.productId),
      );
      setServerWrong(ids);
      if (err instanceof ApiError && err.code === 'STOCK_ORDER_CHANGED') {
        // Somebody received or closed it meanwhile: nothing is added twice.
        setOrderId('');
        setPieces({});
        setError(w.changed);
      } else if (ids.length === 0) setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      ref={box}
      data-testid="delivery"
      style={{
        border: '1px solid var(--line)',
        borderRadius: '0.5rem',
        padding: '0.75rem 1rem',
        marginBottom: '1rem',
      }}
    >
      <h3>{p.deliveryTitle}</h3>
      <p className="small muted">{p.deliveryHint}</p>
      {sentOrders.length > 0 ? (
        <p>
          <select
            aria-label={p.orderTitle}
            disabled={busy}
            value={order ? orderId : ''}
            onChange={(e) => {
              setOrderId(e.target.value);
              setPieces(e.target.value ? cameFrom(e.target.value) : suggested());
              setAllRows(false);
              setError('');
            }}
          >
            <option value="">{p.orderTitle}: —</option>
            {sentOrders.map((x) => (
              <option key={x.id} value={x.id}>
                {[fill(w.orderOf, { date: sentOn(x, tag) }), x.supplier]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </select>
        </p>
      ) : null}
      {!order && suppliers.length > 0 ? (
        <p>
          <select
            aria-label={p.deliverySupplier}
            disabled={busy}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          >
            <option value="">{p.supplierAll}</option>
            {suppliers.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </p>
      ) : null}
      <ul className="commission-list">
        {parsed.map(({ product: x, n }) => (
          <li key={x.id} className="commission-row" data-testid="delivery-row">
            <span style={{ flex: '1 1 12rem' }}>{x.name}</span>
            <span className="small muted">
              {x.stockQuantity === null
                ? p.stocktakeWasNone
                : p.stocktakeWas.replace('{n}', String(x.stockQuantity))}
              {missing?.has(x.id) ? ` · ${fill(w.ordered, { n: String(missing.get(x.id)) })}` : ''}
              {lacks(x.id) ? (
                <strong> · {fill(w.missing, { n: String(lacks(x.id)) })}</strong>
              ) : null}
            </span>
            <span className="commission-row__input">
              <input
                id={`delivery-${x.id}`}
                readOnly={busy}
                inputMode="numeric"
                aria-label={p.deliveryCame.replace('{name}', x.name)}
                aria-invalid={bad(x.id, n) || undefined}
                aria-describedby={bad(x.id, n) ? `delivery-${x.id}-error` : undefined}
                placeholder="—"
                value={pieces[x.id] ?? ''}
                onChange={(e) => {
                  setConflicts(conflicts.filter((id) => id !== x.id));
                  setPieces({ ...pieces, [x.id]: e.target.value });
                  setServerWrong(serverWrong.filter((id) => id !== x.id));
                  setEmpty(false);
                  setError('');
                }}
              />
              <span aria-hidden="true">{p.pieces}</span>
            </span>
            <FieldError
              id={`delivery-${x.id}-error`}
              text={
                conflicts.includes(x.id)
                  ? p.stockChanged
                  : x.id === emptyId && n === null
                    ? p.deliveryEmpty
                    : bad(x.id, n)
                      ? fill(t.guard.numberRange, { min: '1', max: '100 000' })
                      : undefined
              }
            />
          </li>
        ))}
      </ul>
      {order && !allRows && shown.length < active.length ? (
        <p>
          <button
            type="button"
            className="btn btn--quiet btn--small"
            onClick={() => setAllRows(true)}
          >
            {w.showAll}
          </button>
        </p>
      ) : null}
      {stillMissing ? (
        <p className="small muted" data-testid="delivery-missing">
          {fill(w.stays, { n: String(stillMissing) })}
        </p>
      ) : null}
      <DeliveryDetails
        salonCurrency={currency}
        products={parsed.filter((r) => typeof r.n === 'number').map((r) => r.product)}
        supplier={order?.supplier ?? supplier}
        text={text}
        errors={request.errors}
        wrong={request.wrong}
        busy={busy}
        onChange={setText}
      />
      <p>
        <button
          type="button"
          className="btn btn--small"
          disabled={busy || parsed.length === 0}
          aria-describedby={error ? 'delivery-save-error' : undefined}
          onClick={() => void save()}
        >
          {p.deliverySave.replace('{n}', String(total))}
        </button>
      </p>
      <FieldError id="delivery-save-error" text={error} />
    </div>
  );
}
