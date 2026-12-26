'use client';

import { useRef, useState, type FormEvent } from 'react';
import { currencyLabel } from '@/lib/time';
import { api } from '@/lib/api';
import { can } from '@/lib/access';
import { errorText, useI18n } from '@/lib/i18n';
import type { Location } from '@/lib/types';
import { useSession } from '../Session';
import { FieldError } from '../ui';

export function ShippingSettings({
  base,
  loc,
  onSaved,
}: {
  base: string;
  loc: Location;
  onSaved: (value: Location) => void;
}) {
  const { t } = useI18n();
  const s = t.shipping;
  const editable = can(useSession(), 'manageSettings');
  const [enabled, setEnabled] = useState(loc.shopFulfillment.includes('shipping'));
  const [price, setPrice] = useState(String((loc.shippingPriceGrosze ?? 0) / 100));
  const [threshold, setThreshold] = useState(
    loc.freeShippingFromGrosze == null ? '' : String(loc.freeShippingFromGrosze / 100),
  );
  const [note, setNote] = useState(loc.shippingNote ?? '');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !editable) return;
    lock.current = true;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      const updated = await api<Location>(base, {
        method: 'PATCH',
        body: {
          version: loc.version,
          shopFulfillment: enabled ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
          ...(enabled && {
            shippingPriceGrosze: Math.round(Number(price) * 100),
            freeShippingFromGrosze: threshold === '' ? null : Math.round(Number(threshold) * 100),
            shippingNote: note.trim() || null,
          }),
        },
      });
      onSaved(updated);
      setSaved(true);
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="card stack"
      aria-labelledby="shipping-title"
      onSubmit={save}
      onChange={() => {
        setSaved(false);
        setError('');
      }}
    >
      <h2 className="h3" id="shipping-title">
        {s.title}
      </h2>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!editable || busy}
          onChange={(e) => setEnabled(e.target.checked)}
        />{' '}
        {s.enable}
      </label>
      {enabled && (
        <>
          <label className="field">
            {s.price} ({currencyLabel(loc.currency)})
            <input
              type="number"
              step="0.01"
              min="0"
              max="100000"
              required
              disabled={!editable || busy}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label className="field">
            {s.threshold} ({currencyLabel(loc.currency)})
            <input
              type="number"
              step="0.01"
              min="0"
              max="100000"
              disabled={!editable || busy}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </label>
          <label className="field">
            {s.note}
            <textarea
              maxLength={250}
              disabled={!editable || busy}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <p className="small muted">{s.returns}</p>
        </>
      )}
      {editable && (
        <div>
          <button className="btn" disabled={busy}>
            {t.common.save}
          </button>
        </div>
      )}
      <FieldError id="shipping-settings-error" text={error} />
      {saved && (
        <p className="note" role="status">
          {t.actions.saved}
        </p>
      )}
    </form>
  );
}
