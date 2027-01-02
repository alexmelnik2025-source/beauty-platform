'use client';

import type { AccountDeleted, AccountDeletion } from '@beauty/api-client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { announceClientSession } from '@/lib/client-session';
import { deletedText, deletionText, type DeletionRow } from '@/lib/delete-account';
import type { DeleteAccountWords } from '@/lib/i18n/deleteAccount';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { clearBookingPlace } from '@/lib/install-banner';
import { FieldError, RetryBox, Spinner } from '../ui';
import { ClientHeader, SignIn } from './ClientVisits';

const NEW_CODE_NEEDED = ['CODE_EXPIRED', 'CODE_NOT_SENT', 'TOO_MANY_ATTEMPTS'];

/** "Delete account" (owner 01.01.2027): what goes and what stays, then "deleted". */
export function DeleteAccount({ words: w }: { words: DeleteAccountWords }) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  /** undefined: loading; null: not signed in. */
  const [data, setData] = useState<AccountDeletion | null | undefined>(undefined);
  const [deleted, setDeleted] = useState<AccountDeleted | null>(null);
  const [loadError, setLoadError] = useState('');
  const [changed, setChanged] = useState(false);
  /** The code was sent: the client types it here. */
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [codeProblem, setCodeProblem] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoadError('');
    setData(undefined);
    try {
      const next = await api<AccountDeletion>('/v1/client/account/deletion', { auth: false });
      if (request === latest.current) setData(next);
    } catch (err) {
      if (request !== latest.current) return;
      if (err instanceof ApiError && err.status === 401) setData(null);
      else setLoadError(errorText(t, err));
    }
  }, [t]);
  useEffect(() => {
    void load();
    return () => {
      latest.current++;
    };
  }, [load]);

  async function sendCode(email: string) {
    setCode('');
    setCodeProblem('');
    await api('/v1/client/auth/code', { method: 'POST', auth: false, body: { email, locale } });
    setAsking(true);
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setChanged(false);
    try {
      await work();
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : '';
      if (err instanceof ApiError && err.status === 401) {
        setAsking(false);
        setData(null);
        announceClientSession();
      } else if (NEW_CODE_NEEDED.includes(reason)) setCodeProblem(t.visits.newCodeNeeded);
      else if (reason === 'INVALID_CODE') setCodeProblem(errorText(t, err));
      else if (reason === 'ACCOUNT_CHANGED' || reason === 'ACCOUNT_DELETION_BLOCKED') {
        setAsking(false);
        setChanged(true);
        await load();
      } else setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  function remove(e: FormEvent, shown: AccountDeletion) {
    e.preventDefault();
    if (asking && code.length !== 6) {
      setCodeProblem(t.booking.codeIncomplete);
      document.getElementById('deletion-code')?.focus();
      return;
    }
    void run(async () => {
      if (shown.codeRequired && !asking) return sendCode(shown.email);
      setCodeProblem('');
      try {
        const result = await api<AccountDeleted>('/v1/client/account/delete', {
          method: 'POST',
          auth: false,
          body: { revision: shown.revision, ...(asking ? { code } : {}) },
        });
        setDeleted(result);
        clearBookingPlace();
        announceClientSession();
      } catch (err) {
        // The sign-in stopped being recent while the client was reading.
        if (err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED')
          return sendCode(shown.email);
        throw err;
      }
    });
  }

  if (deleted) {
    return (
      <div className="booking" style={{ overflowWrap: 'anywhere' }}>
        <ClientHeader />
        <main className="narrow">
          <div className="deletion-done" role="status">
            <h1>{w.done}</h1>
            {deletedText(deleted.visits, w, tag).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <Link className="btn btn--block" href={`/${locale}`}>
            {w.ready}
          </Link>
        </main>
      </div>
    );
  }

  const text = data && deletionText(data, w, tag);
  return (
    <div className="booking" style={{ overflowWrap: 'anywhere' }}>
      <ClientHeader>
        <h1 className="salon-name">{w.title}</h1>
      </ClientHeader>
      <main className="narrow stack">
        {data ? (
          <Link className="small" href={`/${locale}/c`}>
            ‹ {t.visits.title}
          </Link>
        ) : null}
        {changed ? (
          <p className="note" role="alert">
            {w.changed}
          </p>
        ) : null}
        {loadError ? (
          <RetryBox onRetry={() => void load()}>{loadError}</RetryBox>
        ) : data === undefined ? (
          <Spinner />
        ) : data === null ? (
          <SignIn
            onSignedIn={() => {
              announceClientSession();
              void load();
            }}
          />
        ) : text ? (
          <form noValidate className="stack" onSubmit={(e) => remove(e, data)}>
            {text.blockers.length > 0 ? (
              <Rows
                kind="blocked"
                rows={[{ key: 'blocked', title: w.blocked, lines: text.blockers }]}
              />
            ) : null}
            {asking ? (
              <>
                <p>{fill(t.visits.codeSent, { email: data.email })}</p>
                <input
                  id="deletion-code"
                  className="code-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  aria-label={t.visits.code}
                  aria-invalid={codeProblem ? true : undefined}
                  aria-describedby={codeProblem ? 'deletion-code-error' : undefined}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''));
                    setCodeProblem('');
                  }}
                />
                <FieldError id="deletion-code-error" text={codeProblem || undefined} />
                <button
                  type="button"
                  className="link-btn small"
                  disabled={busy}
                  onClick={() => void run(() => sendCode(data.email))}
                >
                  {t.visits.resend}
                </button>
              </>
            ) : (
              <>
                {text.money.length > 0 ? (
                  <Rows kind="money" rows={text.money} saveCode={w.saveCode} />
                ) : null}
                <Rows rows={text.details} />
              </>
            )}
            <Link className="btn btn--block" href={`/${locale}/c`}>
              {w.keep}
            </Link>
            <button
              className="btn btn--danger btn--block"
              disabled={busy || text.blockers.length > 0}
              aria-describedby={error ? 'deletion-error' : undefined}
            >
              {w.forever}
            </button>
            <FieldError id="deletion-error" text={error || undefined} />
          </form>
        ) : null}
      </main>
    </div>
  );
}

function Rows(props: { rows: DeletionRow[]; kind?: 'money' | 'blocked'; saveCode?: string }) {
  const [before, after] = (props.saveCode ?? '').split('{code}');
  return (
    <div className={`deletion-card${props.kind ? ` deletion-card--${props.kind}` : ''}`}>
      {props.rows.map((row) => (
        <div key={row.key}>
          <strong>{row.title}</strong>
          {row.lines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          {row.code ? (
            <p>
              {before}
              <b style={{ whiteSpace: 'nowrap' }}>{row.code}</b>
              {after}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}
