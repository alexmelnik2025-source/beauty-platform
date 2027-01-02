'use client';

import type { components } from '@beauty/api-client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { ErrorBox, FieldError, LanguageSwitch, Spinner } from '../ui';
import { complaintWords } from './words';

type Decision = components['schemas']['ContentDecision'];

/** N97: what was hidden and why, and the answer of the salon or the author, by the letter's link. */
export function DecisionPage({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const words = complaintWords[locale];
  const url = `/v1/public/content-decisions/${encodeURIComponent(token)}`;
  const [decision, setDecision] = useState<Decision | null>(null);
  const [failed, setFailed] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Decision>(url, { auth: false })
      .then((found) => {
        setDecision(found);
        setText(found.answer ?? '');
      })
      .catch((err) => setFailed(errorText(t, err)));
  }, [url, t]);

  async function send() {
    setBusy(true);
    setError('');
    try {
      setDecision(
        await api<Decision>(`${url}/answer`, { method: 'PUT', body: { text }, auth: false }),
      );
    } catch (err) {
      setError(errorText(t, err));
      // It may have been decided meanwhile.
      await api<Decision>(url, { auth: false }).then(setDecision, () => undefined);
    } finally {
      setBusy(false);
    }
  }

  if (!decision) return failed ? <ErrorBox>{failed}</ErrorBox> : <Spinner />;
  const title = decision.kind === 'photo' ? words.hiddenPhoto : words.hiddenReview;
  const status = {
    hidden: null,
    answered: words.answered,
    closed: words.final,
    kept: words.restored,
  }[decision.status];
  return (
    <div className="booking">
      <header className="salon-head">
        <div className="salon-head-inner">
          <div className="top">
            <span className="small muted">{decision.salonName}</span>
            <LanguageSwitch />
          </div>
          <h1 className="salon-name">{title}</h1>
        </div>
      </header>
      <main className="narrow stack" style={{ overflowWrap: 'anywhere' }}>
        {status ? (
          <p className="note" role="status">
            {status}
          </p>
        ) : null}
        {decision.photoUrl ? (
          <img src={decision.photoUrl} alt={title} style={{ maxWidth: '100%', maxHeight: 360 }} />
        ) : null}
        {decision.text ? <blockquote className="review-text">{decision.text}</blockquote> : null}
        <p>
          <b>{words.reason}:</b> {words.reasons[decision.reason]}
          {decision.note ? (
            <>
              <br />
              {decision.note}
            </>
          ) : null}
        </p>
        {decision.canAnswer ? (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void send();
            }}
          >
            <p>
              {fill(words.until, {
                date: new Intl.DateTimeFormat(LOCALE_TAGS[locale], { dateStyle: 'long' }).format(
                  new Date(decision.answerUntil),
                ),
              })}
            </p>
            <label className="field">
              <span>{words.answer}</span>
              <textarea
                required
                rows={5}
                maxLength={500}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <button
              className="btn btn--primary"
              disabled={busy}
              aria-describedby={error ? 'decision-error' : undefined}
            >
              {words.sendAnswer}
            </button>
            <FieldError id="decision-error" text={error} />
          </form>
        ) : decision.answer ? (
          <p>
            <b>{words.answer}:</b> {decision.answer}
          </p>
        ) : null}
      </main>
    </div>
  );
}
