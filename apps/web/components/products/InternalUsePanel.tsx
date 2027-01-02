'use client';

import { useEffect, useRef, useState } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { Product, Staff } from '@/lib/types';
import { useSalonTag, useSession } from '../Session';
import { FieldError } from '../ui';

/** N71: "Do sprzedaży · Odłożone · W pracy" — of one product or of the whole stock. */
export function StockNumbers({
  toSell,
  aside,
  work,
}: {
  toSell: number | null;
  aside: number;
  work: number;
}) {
  const w = useI18n().t.products.atWork;
  return (
    <dl className="stock-numbers" data-testid="stock-numbers">
      {[
        [w.toSell, toSell ?? '—'],
        [w.aside, aside],
        [`${w.work} (${w.days30})`, work],
      ].map(([label, n]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{n}</dd>
        </div>
      ))}
    </dl>
  );
}

/** N71 "Do pracy": pieces leave the shelf for work, for one person or for everybody. */
export function InternalUsePanel({
  base,
  product: x,
  toSell,
  work,
  onSaved,
}: {
  base: string;
  product: Product;
  toSell: number;
  work: number;
  onSaved: () => void;
}) {
  const { t, locale } = useI18n();
  const w = t.products.atWork;
  const tag = useSalonTag();
  const { location } = useSession();
  const [text, setText] = useState('1');
  const [staffId, setStaffId] = useState('');
  const [staff, setStaff] = useState<Staff[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sent = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    let open = true;
    api<Staff[]>(`${base}/staff`).then(
      (list) => open && setStaff(list.filter((s) => s.active)),
      (cause) => open && setError(errorText(t, cause)),
    );
    return () => {
      open = false;
    };
  }, [base, t]);
  const quantity = /^\d{1,6}$/.test(text.trim()) ? Number(text) : 0;
  const month = new Date().toLocaleDateString(tag, {
    month: 'long',
    year: 'numeric',
    timeZone: location.timezone,
  });

  async function save() {
    if (busy) return;
    if (quantity < 1) {
      setError(t.products.wrongPieces);
      return;
    }
    setBusy(true);
    setError('');
    const body = { quantity, staffId: staffId || null };
    const signature = JSON.stringify(body);
    // A lost answer may be sent again without taking the pieces twice.
    if (sent.current?.signature !== signature)
      sent.current = { signature, key: newIdempotencyKey() };
    try {
      await api(`${base}/products/${x.id}/internal-use`, {
        method: 'POST',
        body,
        idempotencyKey: sent.current.key,
      });
      sent.current = null;
      onSaved();
    } catch (cause) {
      setError(errorText(t, cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="internal-use" data-testid="internal-use" lang={locale}>
      <p className="small muted">{fill(w.onShelf, { n: String(toSell) })}</p>
      <div className="row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="field">
          <span>{w.howMany}</span>
          <input
            type="number"
            min={1}
            max={Math.max(1, toSell)}
            inputMode="numeric"
            value={text}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `internal-use-${x.id}-error` : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setError('');
            }}
          />
        </label>
        <label className="field">
          <span>{w.forWhom}</span>
          <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            <option value="">{w.everyone}</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn--small"
          aria-label={`${w.confirm} — ${x.name}`}
          disabled={busy}
          onClick={() => void save()}
        >
          {w.confirm}
        </button>
      </div>
      <FieldError id={`internal-use-${x.id}-error`} text={error} />
      <ul className="small internal-use__after">
        <li>
          {w.toSell}: {toSell} → {Math.max(0, toSell - quantity)}
        </li>
        <li>
          {w.work} ({w.days30}): {work} → {work + quantity}
        </li>
        <li data-testid="internal-use-cost">
          {w.cost} · {month}:{' '}
          {x.purchasePriceGrosze === null
            ? w.noCost
            : `+${formatPrice(x.purchasePriceGrosze * quantity, location.currency, tag)}`}
        </li>
      </ul>
      {x.active && (x.inMarketplace || x.inSalonShop) ? (
        <p className="small muted">{w.fewer}</p>
      ) : null}
    </div>
  );
}
