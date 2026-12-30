'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthPage } from '@/components/AuthPage';
import { FieldError, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';

type Field = 'password' | 'repeat';

/**
 * B1 (QA 30.11.2026): the link from the "Reset hasła" e-mail (/reset-password?token=…) — a new
 * password twice, the same rule as at sign-up (at least 10 characters), errors at the fields.
 * Setting it signs out every device; then the person signs in with the new password.
 */
export default function ResetPasswordPage() {
  const { t, locale } = useI18n();
  /** Null until the link is read (after the first render, so it matches the server's). */
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});
  /** A refusal not about the fields (too many tries, no network), said under the button. */
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'form' | 'done' | 'invalid'>('form');

  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get('token') ?? '';
    setToken(fromLink);
    if (fromLink.length < 20) setState('invalid');
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token || busy) return;
    setSaveError('');
    const own: Partial<Record<Field, string>> = {};
    if (!password) own.password = t.onboarding.fieldRequired;
    else if (password.length < 10) own.password = t.auth.passwordHint;
    else if (password.length > 128) own.password = t.auth.passwordTooLong;
    if (!own.password) {
      if (!repeat) own.repeat = t.onboarding.fieldRequired;
      else if (repeat !== password) own.repeat = t.auth.passwordsDiffer;
    }
    const first = (['password', 'repeat'] as const).find((f) => own[f]);
    if (first) {
      setProblems(own);
      e.currentTarget.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    setProblems({});
    try {
      await api('/v1/auth/reset-password', {
        method: 'POST',
        auth: false,
        body: { token, newPassword: password },
      });
      setState('done');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_TOKEN') setState('invalid');
      else if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        const paths = Array.isArray(err.details)
          ? (err.details as { path?: string }[]).map((d) => d.path)
          : [];
        if (paths.includes('token')) setState('invalid');
        else setProblems({ password: t.auth.passwordHint });
      } else setSaveError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  const invalid = (field: Field) => ({
    'aria-invalid': problems[field] ? true : undefined,
    'aria-describedby': problems[field] ? `reset-${field}-error` : undefined,
  });

  return (
    <AuthPage query={token ? `?token=${encodeURIComponent(token)}` : ''}>
      <h1>{t.auth.resetTitle}</h1>
      {token === null ? <Spinner /> : null}
      {state === 'invalid' ? (
        <>
          <p className="note">{t.auth.resetInvalid}</p>
          <Link className="btn btn--block" href={`/${locale}/forgot-password`}>
            {t.auth.requestNewLink}
          </Link>
        </>
      ) : null}
      {state === 'done' ? (
        <>
          <p className="note" role="status">
            {t.auth.resetDone}
          </p>
          <Link className="btn btn--block" href={`/${locale}/login`}>
            {t.auth.signIn}
          </Link>
        </>
      ) : null}
      {token && state === 'form' ? (
        <form noValidate className="form" onSubmit={(e) => void submit(e)}>
          <label className="field">
            <span>
              {t.auth.newPassword} · {t.auth.passwordHint}
            </span>
            <input
              type="password"
              name="password"
              autoComplete="new-password"
              readOnly={busy}
              minLength={10}
              required
              value={password}
              {...invalid('password')}
              onChange={(e) => {
                setPassword(e.target.value);
                setProblems({ ...problems, password: undefined });
                setSaveError('');
              }}
            />
            <FieldError id="reset-password-error" text={problems.password} />
          </label>
          <label className="field">
            <span>{t.auth.repeatPassword}</span>
            <input
              type="password"
              name="repeat"
              autoComplete="new-password"
              readOnly={busy}
              required
              value={repeat}
              {...invalid('repeat')}
              onChange={(e) => {
                setRepeat(e.target.value);
                setProblems({ ...problems, repeat: undefined });
                setSaveError('');
              }}
            />
            <FieldError id="reset-repeat-error" text={problems.repeat} />
          </label>
          <button
            className="btn btn--block"
            disabled={busy}
            aria-describedby={saveError ? 'reset-save-error' : undefined}
          >
            {t.auth.resetSave}
          </button>
          <FieldError id="reset-save-error" text={saveError} />
          {saveError ? (
            <Link href={`/${locale}/forgot-password`}>{t.auth.requestNewLink}</Link>
          ) : null}
        </form>
      ) : null}
    </AuthPage>
  );
}
