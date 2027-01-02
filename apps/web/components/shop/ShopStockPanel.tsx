'use client';

import { useId, useRef, useState } from 'react';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { ShopStock } from '../../../shared/shopStock';
import { closedStock, stockPanel } from '../../../shared/shopStockPanel';
import { stockWords } from '../../../shared/shopStockWords';
import { ErrorBox, FieldError } from '../ui';
import { useSalonTag } from '../Session';

export function ShopStockPanel({
  path,
  currency,
  disabled,
  onStock,
}: {
  path: string;
  currency: string;
  disabled: boolean;
  onStock: (stock: ShopStock) => void;
}) {
  const id = useId();
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const w = stockWords[locale in stockWords ? (locale as keyof typeof stockWords) : 'en'];
  const [state, set] = useState(closedStock);
  const [original, setOriginal] = useState(state.draft);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const [stockChanged, setStockChanged] = useState(false);
  function close(action: () => void) {
    if (
      panel.inputs.some(({ field, value }) => original[field] !== value) &&
      !window.confirm(t.settings.unsaved + ' — ' + t.settings.discard + '?')
    )
      return;
    action();
  }
  const panel = stockPanel(
    state,
    (next) => {
      if (next.editor && !state.editor) setOriginal(next.draft);
      if (next.busy || next.editor || !next.stock) setStockChanged(false);
      set(next);
    },
    w,
    (price) => formatPrice(price, currency, tag),
    async (change) => {
      let result: ShopStock;
      if (change) {
        // Retry only after a fresh read. The version is part of the command.
        const body = JSON.stringify(change);
        const retry = pending.current?.body === body ? pending.current : null;
        pending.current = retry ?? { body, key: newIdempotencyKey() };
        try {
          result = await api<ShopStock>(path, {
            method: 'PATCH',
            body: change,
            idempotencyKey: pending.current.key,
          });
          // A replay can return a cached snapshot from before a later sale.
          if (retry) result = await api<ShopStock>(path);
        } catch (cause) {
          if (!(cause instanceof ApiError) || cause.code !== 'VERSION_CONFLICT') throw cause;
          result = await api<ShopStock>(path);
          setStockChanged(true);
        }
        pending.current = null;
      } else {
        result = await api<ShopStock>(path);
      }
      onStock(result);
      return result;
    },
    (cause) => errorText(t, cause),
  );
  const busy = disabled || state.busy;
  return (
    <div className="stack">
      <button
        className="btn btn--quiet"
        type="button"
        disabled={busy}
        aria-expanded={panel.open}
        onClick={() => close(panel.toggle)}
      >
        {w.title}
      </button>
      {panel.open && (
        <div className="stack" aria-busy={state.busy}>
          {stockChanged && <ErrorBox>{t.products.stockChanged}</ErrorBox>}
          {state.error && (
            <>
              <ErrorBox>{state.error}</ErrorBox>
              <button
                className="btn btn--quiet"
                type="button"
                disabled={busy}
                onClick={panel.retry}
              >
                {t.common.retry}
              </button>
            </>
          )}
          {state.busy && <p role="status">{t.common.loading}</p>}
          {panel.rows.map(({ text, label, action }, index) => (
            <div key={index} className="row" style={{ overflowWrap: 'anywhere' }}>
              {text && <span>{text}</span>}
              {label && action && (
                <button className="btn btn--quiet" type="button" disabled={busy} onClick={action}>
                  {label}
                </button>
              )}
            </div>
          ))}
          {state.editor && (
            <>
              <p>{panel.context}</p>
              {panel.inputs.map(({ field, label, error, value, update }) => (
                <label key={field}>
                  {label}
                  <input
                    value={value}
                    onChange={(event) => update(event.target.value)}
                    disabled={busy}
                    maxLength={120}
                    inputMode={
                      field === 'promotion'
                        ? 'decimal'
                        : field === 'quantity' || field === 'paoMonths'
                          ? 'numeric'
                          : 'text'
                    }
                    aria-invalid={!!error}
                    aria-describedby={error ? id + field : undefined}
                  />
                  <FieldError id={id + field} text={error} />
                </label>
              ))}
              <div className="row">
                <button type="button" className="btn" disabled={busy} onClick={panel.save}>
                  {t.common.save}
                </button>
                <button
                  type="button"
                  className="btn btn--quiet"
                  disabled={busy}
                  onClick={() => close(panel.cancel)}
                >
                  {t.common.cancel}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
