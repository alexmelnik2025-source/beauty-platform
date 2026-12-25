'use client';

import { useId, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { ShopStock } from '../../../shared/shopStock';
import { closedStock, stockPanel } from '../../../shared/shopStockPanel';
import { stockWords } from '../../../shared/shopStockWords';
import { ErrorBox, FieldError } from '../ui';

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
  const w = stockWords[locale === 'tr' || locale === 'sq' ? 'en' : locale];
  const [state, set] = useState(closedStock);
  const [original, setOriginal] = useState(state.draft);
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
      set(next);
    },
    w,
    (price) => formatPrice(price, currency, LOCALE_TAGS[locale]),
    async (change) => {
      const result = await api<ShopStock>(path, change ? { method: 'PATCH', body: change } : {});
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
