'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { formatPrice } from '@/lib/time';
import type { Product, PurchasePrices } from '@/lib/types';
import {
  DELIVERY_CURRENCIES,
  type DeliveryErrors,
  type DeliveryLineText,
  type DeliveryText,
} from '../../../shared/deliveryDetails';
import { deliveryWords } from '../../../shared/deliveryWords';
import { useSalonTag } from '../Session';
import { FieldError } from '../ui';

/** N73: everything a delivery may say besides the pieces. Folded, so one number is enough. */
export function DeliveryDetails({
  salonCurrency,
  products,
  supplier,
  text,
  errors,
  wrong,
  busy,
  onChange,
}: {
  salonCurrency: string;
  /** The products that came. */
  products: readonly Product[];
  /** The one the list shows, '' = all. */
  supplier: string;
  text: DeliveryText;
  errors: DeliveryErrors;
  wrong: boolean;
  busy: boolean;
  onChange: (text: DeliveryText) => void;
}) {
  const { t, locale } = useI18n();
  const w = deliveryWords[locale];
  const tag = useSalonTag();
  const [asked, setAsked] = useState(false);
  const currency = text.currency || salonCurrency;
  const set = (change: Partial<DeliveryText>) => onChange({ ...text, ...change });
  const setLine = (id: string, change: DeliveryLineText) =>
    set({ lines: { ...text.lines, [id]: { ...text.lines[id], ...change } } });
  return (
    <details
      className="delivery-details"
      data-testid="delivery-details"
      // A wrong field is never hidden.
      open={asked || wrong}
      onToggle={(e) => setAsked(e.currentTarget.open)}
    >
      <summary>
        {w.more} <span className="small muted">{w.optional}</span>
      </summary>
      {products.length === 0 ? <p className="small muted">{w.empty}</p> : null}
      {products.map(({ id, name, purchasePriceGrosze }) => {
        const line = text.lines[id] ?? {};
        return (
          <fieldset key={id} disabled={busy} data-testid="delivery-line">
            <legend>{name}</legend>
            <Field
              label={`${w.price} (${currency})`}
              hint={
                purchasePriceGrosze === null
                  ? undefined
                  : fill(w.now, { amount: formatPrice(purchasePriceGrosze, salonCurrency, tag) })
              }
              error={errors.lines[id]?.price ? t.services.priceInvalid : undefined}
              value={line.price ?? ''}
              onChange={(price) => setLine(id, { price })}
              decimal
            />
            <Field
              label={w.lot}
              maxLength={80}
              value={line.lot ?? ''}
              onChange={(lot) => setLine(id, { lot })}
            />
            <Field
              label={w.expires}
              maxLength={10}
              error={errors.lines[id]?.expires ? w.wrongDate : undefined}
              value={line.expires ?? ''}
              onChange={(expires) => setLine(id, { expires })}
            />
          </fieldset>
        );
      })}
      <fieldset disabled={busy}>
        <legend className="visually-hidden">{w.more}</legend>
        <Field
          label={t.products.supplier}
          maxLength={80}
          placeholder={supplier}
          value={text.supplier}
          onChange={(supplier) => set({ supplier })}
        />
        <div className="field">
          <label htmlFor="delivery-currency">{w.currency}</label>
          <select
            id="delivery-currency"
            value={currency}
            onChange={(e) =>
              set({ currency: e.target.value === salonCurrency ? '' : e.target.value })
            }
          >
            {[...new Set([salonCurrency, ...DELIVERY_CURRENCIES])].map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </div>
        {currency === salonCurrency ? null : (
          <Field
            label={fill(w.rate, { from: currency, to: salonCurrency })}
            hint={w.rateHint}
            error={errors.rate ? w.wrongRate : undefined}
            value={text.rate}
            onChange={(rate) => set({ rate })}
            decimal
          />
        )}
        <Field
          label={`${w.shipping} (${currency})`}
          hint={w.shippingHint}
          error={
            errors.shipping === 'money'
              ? t.services.priceInvalid
              : errors.shipping
                ? w.needsPrice
                : undefined
          }
          value={text.shipping}
          onChange={(shipping) => set({ shipping })}
          decimal
        />
      </fieldset>
      <p className="small muted">{w.hint}</p>
    </details>
  );
}

function Field({
  label,
  hint,
  error,
  value,
  onChange,
  decimal,
  maxLength,
  placeholder,
}: {
  label: ReactNode;
  hint?: string;
  error?: string;
  value: string;
  onChange: (value: string) => void;
  decimal?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const id = useId();
  const about = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        inputMode={decimal ? 'decimal' : undefined}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={about || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint ? (
        <span id={`${id}-hint`} className="small muted">
          {hint}
        </span>
      ) : null}
      <FieldError id={`${id}-error`} text={error} />
    </div>
  );
}

/** N73: how the purchase price changed from one delivery to the next. */
export function DeliveryPrices({ base, productId }: { base: string; productId: string }) {
  const { t, locale } = useI18n();
  const w = deliveryWords[locale];
  const tag = useSalonTag();
  const [list, setList] = useState<PurchasePrices | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let open = true;
    api<PurchasePrices>(`${base}/products/${productId}/purchase-prices`).then(
      (answer) => open && setList(answer),
      (cause) => open && setError(errorText(t, cause)),
    );
    return () => {
      open = false;
    };
  }, [base, productId, t]);
  const percent = new Intl.NumberFormat(tag, {
    signDisplay: 'exceptZero',
    maximumFractionDigits: 1,
  });
  return (
    <div data-testid="delivery-prices">
      <h3 className="small">{w.prices}</h3>
      {error ? (
        <p className="small" role="alert">
          {error}
        </p>
      ) : !list ? (
        <p className="small muted">{t.common.loading}</p>
      ) : list.prices.length === 0 ? (
        <p className="small muted">{w.noPrices}</p>
      ) : (
        <ul className="small" style={{ margin: 0, paddingLeft: '1.2rem' }}>
          {list.prices.map((x) => (
            <li key={x.id}>
              {[
                x.date,
                formatPrice(x.unitCostGrosze, list.currency, tag),
                x.exchangeRate !== null && formatPrice(x.unitPriceGrosze, x.priceCurrency, tag),
                x.changePercent && `${percent.format(x.changePercent)}%`,
                `${x.quantity} ${t.products.pieces}`,
                x.supplier,
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
