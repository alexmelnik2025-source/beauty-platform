'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthPage } from '@/components/AuthPage';
import { Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { errorText, useI18n } from '@/lib/i18n';

export default function VerifyEmailPage() {
  const { t, locale } = useI18n();
  const [token, setToken] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'working' | 'ok' | 'failed'>('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('token') ?? '';
    setToken(value);
    setState(value ? 'ready' : 'failed');
  }, []);

  // Mail previews can run JavaScript. Only consume the link on explicit confirmation.
  async function confirmEmail() {
    setState('working');
    setError('');
    try {
      await api('/v1/auth/verify-email', { method: 'POST', auth: false, body: { token } });
      setState('ok');
    } catch (err) {
      if (err instanceof ApiError && ['INVALID_TOKEN', 'VALIDATION_ERROR'].includes(err.code)) {
        setState('failed');
      } else {
        setError(errorText(t, err));
        setState('ready');
      }
    }
  }

  return (
    <AuthPage query={token ? `?token=${encodeURIComponent(token)}` : ''}>
      {state === 'loading' ? <Spinner /> : null}
      {state === 'ready' ? (
        <>
          <button type="button" className="btn btn--block" onClick={() => void confirmEmail()}>
            {t.auth.confirmEmail}
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </>
      ) : null}
      {state === 'working' ? <Spinner label={t.auth.verifying} /> : null}
      {state === 'ok' ? (
        <>
          <h1>{t.auth.verified}</h1>
          <Link className="btn btn--block" href={`/${locale}/login`}>
            {t.auth.signIn}
          </Link>
        </>
      ) : null}
      {state === 'failed' ? <p className="alert">{t.auth.verifyFailed}</p> : null}
    </AuthPage>
  );
}
