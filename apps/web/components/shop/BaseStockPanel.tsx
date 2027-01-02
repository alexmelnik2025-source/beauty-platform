'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import type { BaseStock } from '@/lib/types';
import { baseStockWords } from '../../../shared/baseStockWords';
import { useSalonTag, useSession } from '../Session';
import { FieldError, Spinner } from '../ui';

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** N67 "Base": who counts the goods, what waits to be sent and which counts differ. */
export function BaseStockPanel({ base, products }: { base: string; products: number }) {
  const { t, locale } = useI18n();
  const w = baseStockWords[locale];
  const tag = useSalonTag();
  const { location } = useSession();
  const [stock, setStock] = useState<BaseStock | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  /** Said where the action is: under "Kto liczy towar" or under the product. */
  const [error, setError] = useState<{ at: string; text: string } | null>(null);

  const load = useCallback(() => api<BaseStock>(`${base}/stock`), [base]);
  useEffect(() => {
    let live = true;
    load().then(
      (next) => live && setStock(next),
      (cause) => live && setLoadError(errorText(t, cause)),
    );
    return () => {
      live = false;
    };
  }, [load, t]);

  async function act(at: string, path: string, method: 'PUT' | 'POST', body: object) {
    setBusy(true);
    setError(null);
    try {
      setStock(await api<BaseStock>(`${base}/stock/${path}`, { method, body }));
      setOpen(null);
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      setError({
        at,
        text:
          code === 'BASE_STOCK_DIFFERENCES'
            ? w.chooseFirst
            : code === 'STOCK_CHANGED'
              ? w.changed
              : errorText(t, cause),
      });
      if (code === 'STOCK_CHANGED') await load().then(setStock, () => undefined);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <FieldError id="base-stock-load-error" text={loadError} />;
  if (!stock) return <Spinner />;
  const when = new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: location.timezone,
  });
  const hidden = stock.waiting - stock.queue.filter((x) => x.status === 'waiting').length;
  return (
    <div className="stack base-stock" data-testid="base-stock">
      <p className="small muted">
        {fill(w.counts, { n: String(products), check: String(stock.differences.length) })}
      </p>
      <fieldset
        disabled={busy}
        aria-describedby={error?.at === 'master' ? 'base-master-error' : undefined}
      >
        <legend>{w.who}</legend>
        {(
          [
            ['base', 'Base', w.baseHint],
            ['vibni', 'VIBNI', w.vibniHint],
          ] as const
        ).map(([master, name, hint]) => (
          <label key={master} className="base-stock__choice">
            <input
              type="radio"
              name="base-stock-master"
              checked={stock.master === master}
              onChange={() => void act('master', 'master', 'PUT', { master })}
            />
            <span>
              <strong>{name}</strong>
              <span className="small muted">{hint}</span>
            </span>
          </label>
        ))}
        <FieldError id="base-master-error" text={error?.at === 'master' ? error.text : undefined} />
      </fieldset>

      <h4>{w.queue}</h4>
      {stock.queue.length ? (
        <ul className="list small" aria-label={w.queue}>
          {stock.queue.map((row) => (
            <li key={row.id} className="base-stock__row">
              <span>
                {t.products.historyKinds[row.kind]} · {row.name} {signed(row.change)}
                <span className="muted">
                  {[
                    when.format(new Date(row.at)),
                    row.attempts > 0 &&
                      row.status === 'waiting' &&
                      fill(w.attempt, { n: String(row.attempts) }),
                    row.status === 'waiting' &&
                      row.baseBefore !== null &&
                      row.target !== null &&
                      fill(w.change, { from: String(row.baseBefore), to: String(row.target) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <strong>{w[row.status]}</strong>
            </li>
          ))}
          {hidden > 0 ? <li className="muted">{fill(w.more, { n: String(hidden) })}</li> : null}
        </ul>
      ) : (
        <p className="small muted">{w.nothing}</p>
      )}
      {stock.sending ? null : <p className="small">{w.off}</p>}

      <h4>{w.differ}</h4>
      {stock.differences.length ? (
        <ul className="list small" aria-label={w.differ}>
          {stock.differences.map((row) => {
            const choose = (use: 'base' | 'vibni') =>
              void act(row.productId, `${row.productId}/resolve`, 'POST', {
                use,
                vibni: row.vibni,
                base: row.base,
              });
            const failed = error?.at === row.productId ? error.text : undefined;
            return (
              <li key={row.productId} className="base-stock__row">
                <span>
                  {row.name}
                  <span className="muted">
                    VIBNI {row.vibni} · Base {row.base}
                  </span>
                </span>
                <button
                  type="button"
                  className="link-btn"
                  disabled={busy}
                  aria-expanded={open === row.productId}
                  aria-label={`${w.choose} — ${row.name}`}
                  onClick={() => {
                    setError(null);
                    setOpen(open === row.productId ? null : row.productId);
                  }}
                >
                  {w.choose}
                </button>
                {open === row.productId ? (
                  <div className="base-stock__answers">
                    <button
                      type="button"
                      className="btn btn--quiet btn--small"
                      disabled={busy}
                      onClick={() => choose('base')}
                    >
                      {fill(w.takeBase, { n: String(row.base) })}
                    </button>
                    <button
                      type="button"
                      className="btn btn--quiet btn--small"
                      disabled={busy}
                      onClick={() => choose('vibni')}
                    >
                      {fill(w.keepVibni, { n: String(row.vibni) })}
                    </button>
                    <FieldError id={`base-gap-${row.productId}`} text={failed} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="small muted">{w.agree}</p>
      )}
      <p className="small muted">{w.silent}</p>
    </div>
  );
}
