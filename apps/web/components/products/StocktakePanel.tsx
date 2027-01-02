'use client';

import { useRef, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import type { Product, ProductList, Stocktake } from '@/lib/types';
import { countWords } from '../../../shared/countWords';
import { FieldError } from '../ui';

/** "" → null (not counted now), "12" → 12; anything else → undefined (wrong). */
function parseCount(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  return /^\d{1,6}$/.test(text) && Number(text) <= 100_000 ? Number(text) : undefined;
}

/** Task 670: the products of the sent list that the server's validation answer is about. */
function wrongProductsOf(err: unknown, sent: string[]): string[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  return (err.details as { path?: string }[]).flatMap((d) => {
    const m = /^counts\.(\d+)(\.|$)/.exec(String(d.path ?? ''));
    const id = m ? sent[Number(m[1])] : undefined;
    return id ? [id] : [];
  });
}

/**
 * Task 457: "Inwentaryzacja" — the owner counts what is on the shelf and writes the numbers for all
 * products on one screen; the server writes each difference to "Historia magazynu" and says how
 * many pieces were missing or extra. An empty field leaves the product as it is.
 */
export function StocktakePanel({
  base,
  products,
  onSaved,
}: {
  base: string;
  products: Product[];
  onSaved: (result: Stocktake) => void;
}) {
  const { t, locale } = useI18n();
  const p = t.products;
  const w = countWords[locale];
  // A refresh of the parent list must not turn untouched defaults into corrections.
  const [baseline, setBaseline] = useState(
    () => new Map(products.map((x) => [x.id, x.stockQuantity])),
  );
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      products.map((x) => [x.id, x.stockQuantity === null ? '' : String(x.stockQuantity)]),
    ),
  );
  const retry = useRef<{ signature: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Task 811 (owner's rule: errors where the action is): a refused "Zapisz inwentaryzację" is
   * said under that button at the bottom of the list, not above it; the counted numbers stay.
   */
  const [error, setError] = useState('');
  /**
   * Task 670 (owner's rule: errors at the field): the products whose number the server did not
   * take; a wrong number typed is said under its field at once. Editing the field clears it.
   */
  const [serverWrong, setServerWrong] = useState<string[]>([]);
  /** Task 721: "Zapisz inwentaryzację" pressed with nothing changed — said under the first field. */
  const [same, setSame] = useState(false);

  const parsed = products.map((x) => ({
    product: { ...x, stockQuantity: baseline.get(x.id) ?? null },
    count: parseCount(counts[x.id] ?? ''),
  }));
  const changes = parsed.flatMap(({ product, count }) =>
    typeof count === 'number' && count !== product.stockQuantity
      ? [{ productId: product.id, quantity: count, expectedQuantity: product.stockQuantity }]
      : [],
  );

  const sameId = same && changes.length === 0 ? parsed[0]?.product.id : undefined;
  const bad = (id: string, value: number | null | undefined) =>
    value === undefined || conflicts.includes(id) || serverWrong.includes(id) || id === sameId;

  async function checkStock() {
    const { products: latest } = await api<ProductList>(base + '/products');
    const stock = new Map(latest.map((x) => [x.id, x.stockQuantity]));
    const stale = changes.filter(
      ({ productId }) => stock.get(productId) !== baseline.get(productId),
    );
    if (stale.length) {
      const next = new Map(baseline);
      for (const { productId } of stale) next.set(productId, stock.get(productId) ?? null);
      setBaseline(next);
      setConflicts(stale.map((x) => x.productId));
      document.getElementById('stocktake-' + stale[0]!.productId)?.focus();
      return true;
    }
    return false;
  }

  async function save() {
    // Task 721 (owner's rule: errors at the field): the button is not silently off — a wrong number
    // or no difference at all sends the cursor to the field that says so.
    const first =
      parsed.find((r) => r.count === undefined || conflicts.includes(r.product.id)) ??
      (changes.length === 0 ? parsed[0] : null);
    if (first) {
      if (changes.length === 0 && first.count !== undefined) setSame(true);
      document.getElementById(`stocktake-${first.product.id}`)?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setServerWrong([]);
    try {
      if (await checkStock()) return;
      const signature = JSON.stringify([base, changes]);
      if (retry.current?.signature !== signature)
        retry.current = { signature, key: newIdempotencyKey() };
      onSaved(
        await api<Stocktake>(`${base}/products/stocktake`, {
          method: 'POST',
          idempotencyKey: retry.current.key,
          body: { counts: changes },
        }),
      );
    } catch (err) {
      // ApiError only exposes error.details. Refresh to identify rows changed during the POST.
      if (err instanceof ApiError && err.status === 409 && err.code === 'STOCK_CHANGED') {
        if (!(await checkStock().catch(() => false))) setError(p.stockChanged);
        return;
      }
      const ids = wrongProductsOf(
        err,
        changes.map((i) => i.productId),
      );
      setServerWrong(ids);
      if (ids.length === 0) setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="stocktake"
      style={{
        border: '1px solid var(--line)',
        borderRadius: '0.5rem',
        padding: '0.75rem 1rem',
        marginBottom: '1rem',
      }}
    >
      <h3>{p.stocktakeTitle}</h3>
      <p className="small muted">{p.stocktakeHint}</p>
      <ul className="commission-list">
        {parsed.map(({ product: x, count }) => (
          <li key={x.id} className="commission-row" data-testid="stocktake-row">
            <span style={{ flex: '1 1 12rem' }}>{x.name}</span>
            <span className="small muted">
              {x.stockQuantity === null
                ? p.stocktakeWasNone
                : p.stocktakeWas.replace('{n}', String(x.stockQuantity))}
            </span>
            <span className="commission-row__input">
              <input
                id={`stocktake-${x.id}`}
                readOnly={busy}
                inputMode="numeric"
                aria-label={p.stocktakeCount.replace('{name}', x.name)}
                aria-invalid={bad(x.id, count) || undefined}
                aria-describedby={bad(x.id, count) ? `stocktake-${x.id}-error` : undefined}
                placeholder="—"
                value={counts[x.id] ?? ''}
                onChange={(e) => {
                  setConflicts(conflicts.filter((id) => id !== x.id));
                  setCounts({ ...counts, [x.id]: e.target.value });
                  setServerWrong(serverWrong.filter((id) => id !== x.id));
                  setSame(false);
                  setError('');
                }}
              />
              <span aria-hidden="true">{p.pieces}</span>
            </span>
            {typeof count === 'number' && x.stockQuantity !== null && count !== x.stockQuantity ? (
              <span className="badge" data-testid="stocktake-diff">
                {count < x.stockQuantity
                  ? p.stocktakeMissing.replace('{n}', String(x.stockQuantity - count))
                  : p.stocktakeExtra.replace('{n}', String(count - x.stockQuantity))}
              </span>
            ) : null}
            <FieldError
              id={`stocktake-${x.id}-error`}
              text={
                conflicts.includes(x.id)
                  ? p.stockChanged
                  : x.id === sameId && count !== undefined
                    ? p.stocktakeSame
                    : bad(x.id, count)
                      ? fill(t.guard.numberRange, { min: '0', max: '100 000' })
                      : undefined
              }
            />
          </li>
        ))}
      </ul>
      {changes.length ? (
        <div data-testid="stocktake-differences">
          <h4>{w.differences}</h4>
          <ul className="list small">
            {changes.map(({ productId, quantity, expectedQuantity }) => {
              const diff = quantity - (expectedQuantity ?? quantity);
              return (
                <li key={productId} className="commission-row">
                  <span style={{ flex: '1 1 12rem' }}>
                    {products.find((x) => x.id === productId)?.name}
                    <span className="muted">
                      {' · '}
                      {expectedQuantity === null
                        ? p.stocktakeWasNone
                        : fill(w.expected, { n: String(expectedQuantity) })}
                    </span>
                  </span>
                  <strong>
                    {quantity}
                    {diff === 0 ? '' : ` · ${diff > 0 ? '+' : '−'}${Math.abs(diff)}`}
                  </strong>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <p>
        <button
          type="button"
          className="btn btn--small"
          disabled={busy || parsed.length === 0}
          aria-describedby={error ? 'stocktake-save-error' : undefined}
          onClick={() => void save()}
        >
          {p.stocktakeSave}
        </button>
      </p>
      <FieldError id="stocktake-save-error" text={error} />
    </div>
  );
}
