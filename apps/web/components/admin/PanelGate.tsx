'use client';

import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ErrorBox, FieldError, RetryBox, Sheet, Spinner } from '@/components/ui';
import { api, ApiError, type RequestOptions } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { encodeQr, qrSvg } from '@/lib/qr';

interface PanelState {
  state: 'setup' | 'locked' | 'open';
  methods: { passkey: boolean; app: boolean };
  expiresAt: string | null;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  backupCodesLeft: number | null;
}
type Call = <T>(path: string, options?: RequestOptions) => Promise<T>;

const PATH = '/v1/admin/access';
const post = <T,>(path: string, body: object = {}) => api<T>(PATH + path, { method: 'POST', body });
const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : '');

const PanelApi = createContext<Call>(api);
/** `api` for the pages of the panel: asks for the second step when the server wants it again. */
export const usePanelApi = (): Call => useContext(PanelApi);

/** What a refused step means here; the browser's own refusal (Face ID cancelled) has no code. */
function useStepError(): (error: unknown) => string {
  const { t } = useI18n();
  return useCallback(
    (error: unknown) =>
      error instanceof ApiError ? errorText(t, error) : t.panelAccess.passkeyFailed,
    [t],
  );
}

/** N94: nothing of the platform panel is shown or loaded before the second step. */
export function PanelGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [panel, setPanel] = useState<PanelState>();
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setPanel(await api<PanelState>(PATH));
    } catch (cause) {
      setError(errorText(t, cause));
    }
  }, [t]);
  useEffect(() => {
    void load();
  }, [load]);

  const finish = useCallback((confirmed: boolean) => {
    setAsking(false);
    answer.current?.(confirmed);
    answer.current = null;
  }, []);
  const call = useCallback<Call>(
    async (path, options) => {
      try {
        return await api(path, options);
      } catch (cause) {
        if (codeOf(cause) === 'PANEL_LOCKED') void load();
        if (codeOf(cause) !== 'PANEL_CONFIRM') throw cause;
        answer.current?.(false);
        const confirmed = await new Promise<boolean>((resolve) => {
          answer.current = resolve;
          setAsking(true);
        });
        if (!confirmed) throw cause;
        return api(path, options);
      }
    },
    [load],
  );

  if (!panel) {
    return error ? (
      <div className="page">
        <RetryBox onRetry={() => void load()}>{error}</RetryBox>
      </div>
    ) : (
      <Spinner />
    );
  }
  if (backupCodes) {
    return (
      <Frame title={t.panelAccess.backupTitle}>
        <BackupCodes codes={backupCodes} onDone={() => setBackupCodes(null)} />
      </Frame>
    );
  }
  const added = (codes: string[] | null) => {
    setBackupCodes(codes);
    void load();
  };
  if (panel.state === 'setup') {
    return (
      <Frame title={t.panelAccess.setupTitle} lead={t.panelAccess.setupLead}>
        <AddMethod call={call} onAdded={added} />
      </Frame>
    );
  }
  if (panel.state === 'locked') {
    return (
      <Frame title={t.panelAccess.lockedTitle} lead={t.panelAccess.lockedLead}>
        <SecondStep methods={panel.methods} onDone={setPanel} />
      </Frame>
    );
  }
  return (
    <PanelApi.Provider value={call}>
      {children}
      <div className="page">
        <Security panel={panel} call={call} onChange={load} onAdded={added} />
      </div>
      {asking ? (
        <Sheet title={t.panelAccess.confirmTitle} onClose={() => finish(false)}>
          <SecondStep
            methods={panel.methods}
            onDone={(next) => {
              setPanel(next);
              finish(true);
            }}
          />
        </Sheet>
      ) : null}
    </PanelApi.Provider>
  );
}

function Frame({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <>
      <div className="page-head">
        <h1>{title}</h1>
      </div>
      <div className="page">
        <div className="stack" style={{ maxWidth: 420 }}>
          {lead ? <p>{lead}</p> : null}
          {children}
        </div>
      </div>
    </>
  );
}

/** A passkey, a code from the app or a backup code: any one of them. */
function SecondStep({
  methods,
  onDone,
}: {
  methods: PanelState['methods'];
  onDone: (panel: PanelState) => void;
}) {
  const { t } = useI18n();
  const words = t.panelAccess;
  const said = useStepError();
  const [backup, setBackup] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ at: 'passkey' | 'code'; text: string } | null>(null);

  async function run(at: 'passkey' | 'code', step: () => Promise<PanelState>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await step());
    } catch (cause) {
      setError({ at, text: said(cause) });
      setBusy(false);
    }
  }
  const passkey = () =>
    run('passkey', async () => {
      const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>('/check/options');
      return post<PanelState>('/check', { passkey: await startAuthentication({ optionsJSON }) });
    });
  const typed = (event: FormEvent) => {
    event.preventDefault();
    const code = value.replace(/\s/g, '');
    if (backup ? code.replace(/-/g, '').length < 16 : !/^\d{6}$/.test(code)) {
      setError({ at: 'code', text: backup ? words.backupInvalid : words.codeInvalid });
      return;
    }
    void run('code', () => post<PanelState>('/check', backup ? { backupCode: code } : { code }));
  };
  const withField = methods.app || backup;
  return (
    <div className="stack">
      {methods.passkey ? (
        <div>
          <button
            type="button"
            className="btn btn--block"
            disabled={busy}
            aria-describedby={error?.at === 'passkey' ? 'panel-passkey-error' : undefined}
            onClick={() => void passkey()}
          >
            {words.usePasskey}
          </button>
          <FieldError
            id="panel-passkey-error"
            text={error?.at === 'passkey' ? error.text : undefined}
          />
        </div>
      ) : null}
      {withField ? (
        <form className="stack" noValidate onSubmit={typed}>
          <label className="field">
            <span>{backup ? words.backupCode : words.appCode}</span>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              inputMode={backup ? 'text' : 'numeric'}
              autoComplete={backup ? 'off' : 'one-time-code'}
              autoCapitalize="characters"
              maxLength={backup ? 40 : 7}
              aria-invalid={error?.at === 'code'}
              aria-describedby={error?.at === 'code' ? 'panel-code-error' : undefined}
            />
            <FieldError
              id="panel-code-error"
              text={error?.at === 'code' ? error.text : undefined}
            />
          </label>
          <button
            className={methods.passkey ? 'btn btn--block btn--quiet' : 'btn btn--block'}
            disabled={busy}
          >
            {words.open}
          </button>
        </form>
      ) : null}
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          setBackup(!backup);
          setValue('');
          setError(null);
        }}
      >
        {backup ? words.noBackup : words.useBackup}
      </button>
    </div>
  );
}

function AddMethod({
  call,
  onAdded,
}: {
  call: Call;
  onAdded: (backupCodes: string[] | null) => void;
}) {
  const { t } = useI18n();
  const words = t.panelAccess;
  const said = useStepError();
  const [app, setApp] = useState<{ secret: string; url: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passkeys, setPasskeys] = useState(true);
  useEffect(() => setPasskeys(browserSupportsWebAuthn()), []);
  const picture = useMemo(() => (app ? qrSvg(encodeQr(app.url), words.qr) : ''), [app, words.qr]);

  async function run(step: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await step();
    } catch (cause) {
      setError(said(cause));
    } finally {
      setBusy(false);
    }
  }
  const send = <T,>(path: string, body: object = {}) =>
    call<T>(PATH + path, { method: 'POST', body });
  const addPasskey = () =>
    run(async () => {
      const optionsJSON = await send<PublicKeyCredentialCreationOptionsJSON>('/passkeys/options');
      const response = await startRegistration({ optionsJSON });
      const { backupCodes } = await send<{ backupCodes: string[] | null }>('/passkeys', {
        name: deviceName() ?? words.passkey,
        response,
      });
      onAdded(backupCodes);
    });
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    const typed = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(typed)) {
      setError(words.codeInvalid);
      return;
    }
    void run(async () => {
      const { backupCodes } = await send<{ backupCodes: string[] | null }>('/app/confirm', {
        code: typed,
      });
      setApp(null);
      setCode('');
      onAdded(backupCodes);
    });
  };

  if (app) {
    return (
      <form className="stack" noValidate onSubmit={confirm}>
        <p>{words.scan}</p>
        <div
          style={{ width: 200, maxWidth: '100%', background: '#fff' }}
          dangerouslySetInnerHTML={{ __html: picture }}
        />
        <details>
          <summary>{words.cannotScan}</summary>
          <code style={{ overflowWrap: 'anywhere' }}>{app.secret.match(/.{1,4}/g)?.join(' ')}</code>
        </details>
        <label className="field">
          <span>{words.appCode}</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            aria-invalid={error !== ''}
            aria-describedby={error ? 'panel-app-error' : undefined}
          />
          <FieldError id="panel-app-error" text={error} />
        </label>
        <div className="chips">
          <button className="btn" disabled={busy}>
            {words.confirm}
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => setApp(null)}>
            {t.common.cancel}
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="stack">
      {passkeys ? (
        <button
          type="button"
          className="btn btn--block"
          disabled={busy}
          onClick={() => void addPasskey()}
        >
          {words.addPasskey}
        </button>
      ) : null}
      <button
        type="button"
        className={passkeys ? 'btn btn--block btn--quiet' : 'btn btn--block'}
        disabled={busy}
        onClick={() => void run(async () => setApp(await send('/app')))}
      >
        {words.addApp}
      </button>
      <ErrorBox>{error}</ErrorBox>
    </div>
  );
}

/** "iPhone", "Mac": how the list tells one passkey from another. */
function deviceName(): string | null {
  const agent = navigator.userAgent;
  return /iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(agent)?.[0] ?? null;
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <p>{t.panelAccess.backupLead}</p>
      <ul className="list" data-testid="panel-backup-codes">
        {codes.map((code) => (
          <li key={code} className="list-row" style={{ cursor: 'default' }}>
            <code style={{ overflowWrap: 'anywhere' }}>{code}</code>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn--block" onClick={onDone}>
        {t.panelAccess.saved}
      </button>
    </>
  );
}

function Security({
  panel,
  call,
  onChange,
  onAdded,
}: {
  panel: PanelState;
  call: Call;
  onChange: () => Promise<void>;
  onAdded: (backupCodes: string[] | null) => void;
}) {
  const { t, locale } = useI18n();
  const words = t.panelAccess;
  const said = useStepError();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(step: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await step();
    } catch (cause) {
      setError(said(cause));
    } finally {
      setBusy(false);
    }
  }
  const remove = (path: string) =>
    run(async () => {
      await call(PATH + path, { method: 'DELETE' });
      await onChange();
    });
  const day = (iso: string) =>
    new Intl.DateTimeFormat(LOCALE_TAGS[locale], { dateStyle: 'medium' }).format(new Date(iso));
  const removal = (name: string, path: string) => (
    <button
      type="button"
      className="btn btn--quiet btn--small"
      disabled={busy}
      aria-label={`${words.remove}: ${name}`}
      onClick={() => void remove(path)}
    >
      {words.remove}
    </button>
  );
  return (
    <details className="section">
      <summary>{words.security}</summary>
      <div className="stack" style={{ maxWidth: 420, paddingTop: 12 }}>
        <ul className="list">
          {panel.passkeys.map((key) => (
            <li key={key.id} className="list-row" style={{ cursor: 'default' }}>
              <span className="grow">
                <strong>
                  {words.passkey} · {key.name}
                </strong>
                <span className="small muted">{day(key.lastUsedAt ?? key.createdAt)}</span>
              </span>
              {removal(key.name, `/passkeys/${key.id}`)}
            </li>
          ))}
          {panel.methods.app ? (
            <li className="list-row" style={{ cursor: 'default' }}>
              <span className="grow">
                <strong>{words.app}</strong>
              </span>
              {removal(words.app, '/app')}
            </li>
          ) : null}
        </ul>
        <ErrorBox>{error}</ErrorBox>
        <AddMethod call={call} onAdded={onAdded} />
        <p className="small muted">
          {fill(words.backupLeft, { count: String(panel.backupCodesLeft ?? 0) })}
        </p>
        <button
          type="button"
          className="btn btn--quiet"
          disabled={busy}
          onClick={() =>
            void run(async () =>
              onAdded(
                (await call<{ backupCodes: string[] }>(`${PATH}/backup-codes`, { method: 'POST' }))
                  .backupCodes,
              ),
            )
          }
        >
          {words.newBackup}
        </button>
        <button
          type="button"
          className="btn btn--quiet"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api(`${PATH}/close`, { method: 'POST' });
              await onChange();
            })
          }
        >
          {words.close}
        </button>
      </div>
    </details>
  );
}
