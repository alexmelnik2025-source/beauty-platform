'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';
import { FieldError } from '../ui';
import { complaintWords, type ReportReason } from './words';

/** N97: "Zgłoś" under a review — a reason from the list and, if wanted, a few words. */
export function ReportForm({
  send,
}: {
  send: (why: { reason: ReportReason; text?: string }) => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const words = complaintWords[locale];
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [text, setText] = useState('');
  const [state, setState] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');
  const [guest, setGuest] = useState(false);
  if (state === 'sent')
    return (
      <p className="note" role="status">
        {words.sent}
      </p>
    );

  async function submit() {
    if (!reason) return;
    setState('sending');
    setError('');
    try {
      await send({ reason, text: text.trim() || undefined });
      setState('sent');
    } catch (err) {
      setState('form');
      // On the salon's public page anybody can press it; a complaint needs an account.
      if (err instanceof ApiError && err.status === 401) setGuest(true);
      else setError(errorText(t, err));
    }
  }

  return (
    <div style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
      <button
        type="button"
        className="link-btn small"
        style={{ minHeight: 44 }}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {words.report}
      </button>
      {open ? (
        <form
          id={id}
          className="form"
          aria-label={words.report}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="field">
            <span>{words.reason}</span>
            <select
              required
              value={reason}
              onChange={(e) => setReason(e.target.value as ReportReason)}
            >
              <option value="" disabled />
              {Object.entries(words.reasons).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{words.details}</span>
            <textarea value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
          </label>
          <button
            className="btn"
            disabled={state === 'sending'}
            aria-describedby={error ? `${id}-error` : undefined}
          >
            {words.send}
          </button>
          {guest ? <Link href={`/${locale}/c`}>{t.visits.signIn}</Link> : null}
          <FieldError id={`${id}-error`} text={error} />
        </form>
      ) : null}
    </div>
  );
}
