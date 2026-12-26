'use client';

import { useRef, useState, type FormEvent } from 'react';
import { currencyLabel } from '@/lib/time';
import { api } from '@/lib/api';
import { can } from '@/lib/access';
import { errorText, useI18n } from '@/lib/i18n';
import type { Location } from '@/lib/types';
import { useSession } from '../Session';
import { FieldError } from '../ui';

function amountInGrosze(input: string) {
  const value = input.trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return null;
  const amount = Number(value.replace(',', '.'));
  return amount <= 100000 ? Math.round(amount * 100) : null;
}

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
  const [submitted, setSubmitted] = useState(false);
  const shippingPriceGrosze = amountInGrosze(price);
  const freeShippingFromGrosze = amountInGrosze(threshold);
  const invalidPrice = shippingPriceGrosze === null;
  const invalidThreshold = threshold !== '' && freeShippingFromGrosze === null;
  const lock = useRef(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || !editable) return;
    setSubmitted(true);
    if (enabled && (invalidPrice || invalidThreshold)) {
      e.currentTarget
        .querySelector<HTMLInputElement>(invalidPrice ? '#shipping-price' : '#shipping-threshold')
        ?.focus();
      return;
    }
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
            shippingPriceGrosze,
            freeShippingFromGrosze,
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
      noValidate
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
              id="shipping-price"
              inputMode="decimal"
              aria-invalid={(submitted && invalidPrice) || undefined}
              aria-describedby={submitted && invalidPrice ? 'shipping-price-error' : undefined}
              required
              disabled={!editable || busy}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <FieldError
              id="shipping-price-error"
              text={submitted && invalidPrice ? t.services.priceInvalid : undefined}
            />
          </label>
          <label className="field">
            {s.threshold} ({currencyLabel(loc.currency)})
            <input
              id="shipping-threshold"
              inputMode="decimal"
              aria-invalid={(submitted && invalidThreshold) || undefined}
              aria-describedby={
                submitted && invalidThreshold ? 'shipping-threshold-error' : undefined
              }
              disabled={!editable || busy}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
            <FieldError
              id="shipping-threshold-error"
              text={submitted && invalidThreshold ? t.services.priceInvalid : undefined}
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
