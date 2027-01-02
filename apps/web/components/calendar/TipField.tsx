'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { currencyLabel } from '@/lib/time';
import { useI18n } from '@/lib/i18n';
import { FieldError } from '../ui';
import { decimalMark, useSalonTag } from '../Session';

/** 1500 → "15", 1550 → "15,50" — for the field. */
function tipInput(hundredths: number, mark: string): string {
  if (hundredths === 0) return '';
  const whole = Math.floor(hundredths / 100);
  const cents = hundredths % 100;
  return cents === 0 ? String(whole) : `${whole}${mark}${String(cents).padStart(2, '0')}`;
}

/** "15", "15,5", "15.50", "" → hundredths (empty = 0); null when it is not an amount. */
export function parseTip(text: string): number | null {
  const compact = text.replace(/\s/g, '').replace(',', '.');
  if (compact === '') return 0;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(compact)) return null;
  const value = Math.round(Number(compact) * 100);
  return value <= 10_000_000 ? value : null;
}

/**
 * Task 229: the tip the client left on a visit that took place — only a note for the report
 * and "Kasa dnia"; not part of the price. An empty field clears it.
 */
export function TipField({
  value,
  currency,
  onSave,
  disabled,
}: {
  value: number;
  currency: string;
  onSave: (tipGrosze: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const mark = decimalMark(useSalonTag());
  const id = useId();
  const [text, setText] = useState(tipInput(value, mark));
  const previousValue = useRef(value);
  useEffect(() => {
    const previous = previousValue.current;
    previousValue.current = value;
    // Keep an unfinished edit when a refresh or a version conflict brings another tip.
    setText((current) => {
      const amount = parseTip(current);
      return amount === previous || amount === value ? tipInput(value, mark) : current;
    });
  }, [value]);
  const parsed = parseTip(text);
  return (
    <form
      className="stack tip-field"
      style={{ gap: 6 }}
      data-testid="tip-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (parsed !== null && parsed !== value) onSave(parsed);
      }}
    >
      <label className="small muted" htmlFor={id}>
        {t.appointment.tip} ({currencyLabel(currency)})
      </label>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={text}
          aria-invalid={parsed === null}
          aria-describedby={parsed === null ? `${id}-error` : `${id}-hint`}
          onChange={(e) => setText(e.target.value)}
          style={{ maxWidth: 140 }}
        />
        <button
          type="submit"
          className="btn btn--quiet btn--small"
          disabled={disabled || parsed === null || parsed === value}
        >
          {t.appointment.tipSave}
        </button>
      </div>
      {/* Task 684 (owner's rule: errors at the field): a wrong amount is a red line with "!" under
          the field (it was the same grey as the hint), and the field gets the red frame. */}
      {parsed === null ? (
        <FieldError id={`${id}-error`} text={t.appointment.tipInvalid} />
      ) : (
        <span id={`${id}-hint`} className="small muted">
          {t.appointment.tipHint}
        </span>
      )}
    </form>
  );
}
