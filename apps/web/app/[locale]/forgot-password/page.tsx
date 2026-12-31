'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthPage } from '@/components/AuthPage';
import { FieldError } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { useLoginQuery } from '@/lib/login-return';

/** A plain look at an e-mail address: something@something.something, no spaces. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * B1 (QA 30.11.2026): "Nie pamiętasz hasła?" — the e-mail of the account; the answer is always
 * the same, so the page never tells whether an account exists. The link in the e-mail opens
 * /reset-password.
 */
export default function ForgotPasswordPage() {
  const { t, locale } = useI18n();
  const loginQuery = useLoginQuery();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  /** A refusal not about the address (too many tries, no network), said under the button. */
  const [sendError, setSendError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');

  // The login page passes the address typed there.
  useEffect(() => {
    const typed = new URLSearchParams(window.location.search).get('email');
    if (typed) setEmail(typed);
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSendError('');
    const typed = email.trim();
    const own = !typed
      ? t.onboarding.fieldRequired
      : !EMAIL_SHAPE.test(typed)
        ? t.booking.emailInvalid
        : '';
    if (own) {
      setEmailError(own);
      e.currentTarget.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
      return;
    }
    setBusy(true);
    setEmailError('');
    try {
      await api('/v1/auth/forgot-password', {
        method: 'POST',
        auth: false,
        body: { email: typed, locale },
      });
      setSent(typed);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setEmailError(t.booking.emailInvalid);
      } else setSendError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage query={loginQuery()}>
      <div className="stack">
        <h1>{t.auth.forgotTitle}</h1>
        {sent ? null : <p className="muted">{t.auth.forgotLead}</p>}
      </div>
      {sent ? (
        <p role="status">{fill(t.auth.forgotSent, { email: sent })}</p>
      ) : (
        <form noValidate className="form" onSubmit={(e) => void submit(e)}>
          <label className="field">
            <span>{t.auth.email}</span>
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              value={email}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? 'forgot-email-error' : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailError('');
                setSendError('');
              }}
            />
            <FieldError id="forgot-email-error" text={emailError} />
          </label>
          <button
            className="btn btn--block"
            disabled={busy}
            aria-describedby={sendError ? 'forgot-send-error' : undefined}
          >
            {t.auth.forgotSend}
          </button>
          <FieldError id="forgot-send-error" text={sendError} />
        </form>
      )}
      <p className="small">
        <Link href={`/${locale}/login${loginQuery()}`}>{t.auth.backToLogin}</Link>
      </p>
    </AuthPage>
  );
}
