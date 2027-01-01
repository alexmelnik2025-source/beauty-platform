'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { AuthPage } from '@/components/AuthPage';
import { ErrorBox, FieldError } from '@/components/ui';
import { api, ApiError, setAccessToken } from '@/lib/api';
import { errorText, fill, useI18n } from '@/lib/i18n';
import { loginQueryFor, loginReturn } from '@/lib/login-return';

type Field = 'email' | 'password' | 'code';

/** B2: answers about the typed code itself, said at the code field (owner's rule). */
const CODE_ERRORS = new Set(['INVALID_CODE', 'CODE_EXPIRED', 'CODE_NOT_SENT', 'TOO_MANY_ATTEMPTS']);

/**
 * Task 656 (owner's rule: errors at the field): which field an answer of the server is about —
 * a wrong e-mail or password under the password, an unconfirmed address under the e-mail.
 * Null when it is about neither (too many tries, no network): then the box on top says it.
 */
function fieldOf(err: unknown): Field | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'INVALID_CREDENTIALS') return 'password';
  if (CODE_ERRORS.has(err.code)) return 'code';
  if (err.code === 'EMAIL_NOT_VERIFIED') return 'email';
  if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
    const paths = (err.details as { path?: string }[]).map((d) => d.path);
    if (paths.includes('email')) return 'email';
    if (paths.includes('password')) return 'password';
    if (paths.includes('code')) return 'code';
  }
  return null;
}

/** A plain look at an e-mail address: something@something.something, no spaces. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Task 686: what is missing or wrong before asking the server, first field first. */
function checkLogin(
  email: string,
  password: string,
  t: ReturnType<typeof useI18n>['t'],
): { field: Field; text: string } | null {
  if (!email.trim()) return { field: 'email', text: t.onboarding.fieldRequired };
  if (!EMAIL_SHAPE.test(email.trim())) return { field: 'email', text: t.booking.emailInvalid };
  if (!password) return { field: 'password', text: t.onboarding.fieldRequired };
  if (password.length > 128) return { field: 'password', text: t.auth.passwordTooLong };
  return null;
}

/**
 * What was typed, on its way to the same page in another language. Kept in memory only: a password
 * must never reach the address or the browser's storage.
 */
let typedBefore: {
  mode: 'password' | 'code';
  email: string;
  password: string;
  codeSent: boolean;
  code: string;
} | null = null;

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; via?: string | string[] }>;
}) {
  // The language menu works before hydration, so its initial links need the return path too.
  const { next, via } = use(searchParams);
  const destination = loginReturn((Array.isArray(next) ? next[0] : next) ?? null);
  const byCode = (Array.isArray(via) ? via[0] : via) === 'code';
  const { t, locale } = useI18n();
  const loginQuery = loginQueryFor(destination);
  const router = useRouter();
  /**
   * B2 (QA 30.11.2026): people invited to a team join with a code and have no password, so the
   * page also signs in with a one-time code from the e-mail — the same one the business app uses.
   */
  const [mode, setMode] = useState(typedBefore?.mode ?? (byCode ? 'code' : 'password'));
  const [email, setEmail] = useState(typedBefore?.email ?? '');
  const [password, setPassword] = useState(typedBefore?.password ?? '');
  const [codeSent, setCodeSent] = useState(typedBefore?.codeSent ?? false);
  const [code, setCode] = useState(typedBefore?.code ?? '');
  const [error, setError] = useState('');
  /** An error shown at its own field; typing in that field takes it away. */
  const [problem, setProblem] = useState<{ field: Field; text: string } | null>(null);
  /** Code sign-in: a refusal not about a field is said under the button that was pressed. */
  const [actionError, setActionError] = useState<{ on: 'submit' | 'resend'; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  /** The code was sent just now (not handed over by the language menu): the cursor goes to it. */
  const codeField = useRef<HTMLInputElement>(null);
  const codeJustSent = useRef(false);
  useEffect(() => {
    if (!codeJustSent.current || busy) return;
    codeJustSent.current = false;
    codeField.current?.focus();
  }, [codeSent, busy]);

  useEffect(() => {
    typedBefore = null;
  }, []);

  /** The text for an answer said at a field: a used-up code asks for a new one. */
  function problemText(err: unknown): string {
    if (err instanceof ApiError && err.code === 'TOO_MANY_ATTEMPTS') return t.auth.codeTooMany;
    // A code nobody asked for reads like a wrong code: it must not tell who has an account.
    if (err instanceof ApiError && err.code === 'CODE_NOT_SENT') return t.errors.INVALID_CODE;
    return errorText(t, err);
  }

  function signedIn(accessToken: string) {
    typedBefore = null;
    setAccessToken(accessToken);
    // Only paths inside this site: never redirect to another address. Without one — straight to
    // the calendar (task 428: no extra hop through /app).
    router.push(destination ?? `/${locale}/app/calendar`);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    // Task 686 (owner's rule: errors at the field): an empty or wrong field used to get the
    // browser's bubble; now it is said under the field and the cursor goes there.
    const own = checkLogin(email, password, t);
    if (own) {
      setProblem(own);
      e.currentTarget.querySelector<HTMLInputElement>(`input[name="${own.field}"]`)?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const res = await api<{ accessToken: string }>('/v1/auth/login', {
        method: 'POST',
        auth: false,
        body: { email, password, clientType: 'web' },
      });
      signedIn(res.accessToken);
    } catch (err) {
      const field = fieldOf(err);
      if (field) setProblem({ field, text: errorText(t, err) });
      else setError(errorText(t, err));
      setBusy(false);
    }
  }

  async function sendCode(on: 'submit' | 'resend', form: HTMLFormElement | null) {
    setActionError(null);
    const typed = email.trim();
    const own = !typed
      ? t.onboarding.fieldRequired
      : !EMAIL_SHAPE.test(typed)
        ? t.booking.emailInvalid
        : null;
    if (own) {
      setProblem({ field: 'email', text: own });
      form?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      // The answer is the same for every address: it never says whether an account exists.
      await api('/v1/auth/code', { method: 'POST', auth: false, body: { email: typed, locale } });
      codeJustSent.current = true;
      setCodeSent(true);
      setCode('');
    } catch (err) {
      if (fieldOf(err) === 'email') setProblem({ field: 'email', text: t.booking.emailInvalid });
      else setActionError({ on, text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!codeSent) {
      await sendCode('submit', e.currentTarget);
      return;
    }
    setActionError(null);
    const typed = code.trim();
    if (!/^\d{6}$/.test(typed)) {
      setProblem({
        field: 'code',
        text: typed ? t.errors.INVALID_CODE : t.onboarding.fieldRequired,
      });
      e.currentTarget.querySelector<HTMLInputElement>('input[name="code"]')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const res = await api<{ accessToken: string }>('/v1/auth/code/verify', {
        method: 'POST',
        auth: false,
        body: { email: email.trim(), code: typed, clientType: 'web', locale },
      });
      signedIn(res.accessToken);
    } catch (err) {
      if (fieldOf(err) === 'code') setProblem({ field: 'code', text: problemText(err) });
      else setActionError({ on: 'submit', text: errorText(t, err) });
      setBusy(false);
    }
  }

  /** The other way of signing in; the address (and "next") stays in the link. */
  function otherWay(): string {
    return `/${locale}/login${loginQuery(mode === 'password' ? { via: 'code' } : undefined)}`;
  }

  function switchTo(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    const next = mode === 'password' ? 'code' : 'password';
    const href = e.currentTarget.getAttribute('href') ?? '';
    window.history.replaceState(null, '', href);
    setMode(next);
    setProblem(null);
    setError('');
    setActionError(null);
    setCodeSent(false);
    setCode('');
  }

  const invalid = (field: Field) => ({
    'aria-invalid': problem?.field === field || undefined,
    'aria-describedby': problem?.field === field ? `login-${field}-error` : undefined,
  });
  const fieldError = (field: Field) => (
    <FieldError
      id={`login-${field}-error`}
      text={problem?.field === field ? problem.text : undefined}
    />
  );
  const emailField = (
    <label className="field">
      <span>{t.auth.email}</span>
      <input
        type="email"
        name="email"
        autoComplete="email"
        required
        value={email}
        {...invalid('email')}
        onChange={(e) => {
          setEmail(e.target.value);
          if (problem?.field === 'email') setProblem(null);
          // A code belongs to the address it was sent to.
          if (codeSent) {
            setCodeSent(false);
            setCode('');
            if (problem?.field === 'code') setProblem(null);
          }
          setActionError(null);
        }}
      />
      {fieldError('email')}
    </label>
  );

  return (
    <AuthPage
      query={loginQuery(mode === 'code' ? { via: 'code' } : undefined)}
      onLanguage={() => {
        typedBefore = { mode, email, password, codeSent, code };
      }}
    >
      <div className="stack">
        <h1>{t.auth.loginTitle}</h1>
        <p className="muted">{mode === 'code' ? t.auth.codeLead : t.auth.loginLead}</p>
      </div>
      {mode === 'password' ? (
        <form noValidate className="form" onSubmit={(e) => void submit(e)}>
          <ErrorBox>{error}</ErrorBox>
          {emailField}
          <label className="field">
            <span>{t.auth.password}</span>
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              {...invalid('password')}
              onChange={(e) => {
                setPassword(e.target.value);
                if (problem?.field === 'password') setProblem(null);
              }}
            />
            {fieldError('password')}
          </label>
          <button className="btn btn--block" disabled={busy}>
            {t.auth.signIn}
          </button>
          <p className="small">
            <Link
              href={`/${locale}/forgot-password${loginQuery(email.trim() ? { email: email.trim() } : undefined)}`}
            >
              {t.auth.forgotLink}
            </Link>
          </p>
        </form>
      ) : (
        <form noValidate className="form" onSubmit={(e) => void submitCode(e)}>
          {emailField}
          {codeSent ? (
            <>
              <p className="small" role="status">
                {fill(t.auth.codeSent, { email: email.trim() })}
              </p>
              <label className="field">
                <span>{t.auth.code}</span>
                <input
                  ref={codeField}
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  {...invalid('code')}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''));
                    if (problem?.field === 'code') setProblem(null);
                    setActionError(null);
                  }}
                />
                {fieldError('code')}
              </label>
            </>
          ) : null}
          <button
            className="btn btn--block"
            disabled={busy}
            aria-describedby={actionError?.on === 'submit' ? 'login-submit-error' : undefined}
          >
            {codeSent ? t.auth.signIn : t.auth.sendCode}
          </button>
          <FieldError
            id="login-submit-error"
            text={actionError?.on === 'submit' ? actionError.text : undefined}
          />
          {codeSent ? (
            <>
              <button
                type="button"
                className="btn btn--quiet btn--block"
                disabled={busy}
                aria-describedby={actionError?.on === 'resend' ? 'login-resend-error' : undefined}
                onClick={(e) => void sendCode('resend', e.currentTarget.form)}
              >
                {t.auth.resendCode}
              </button>
              <FieldError
                id="login-resend-error"
                text={actionError?.on === 'resend' ? actionError.text : undefined}
              />
            </>
          ) : null}
        </form>
      )}
      {/* A link, not a button: "Zaloguj się" stays the only button with that name. */}
      <a className="btn btn--quiet btn--block" href={otherWay()} onClick={switchTo}>
        {mode === 'password' ? t.auth.codeSignIn : t.auth.usePassword}
      </a>
      <p className="small">
        {t.auth.noAccount}{' '}
        <Link href={`/${locale}/register${loginQuery()}`}>{t.auth.createAccount}</Link>
      </p>
    </AuthPage>
  );
}
