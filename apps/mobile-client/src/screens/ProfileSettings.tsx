import type { ClientMarketingList, ClientMarketingPreference } from '@beauty/api-client';
import { wrapText } from './profile/text';
import { MarketAddress } from './MarketAddress';
import {
  memo,
  useEffectEvent,
  useId,
  useState,
  useCallback,
  useLayoutEffect,
  useEffect,
  useRef,
} from 'react';
import { ActivityIndicator, Platform, Switch, Text, View } from 'react-native';
import { ApiError, myDataFileName, type ClientApi, type ClientPerson, type Locale } from '../api';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { API_URL } from '../config';
import { LanguageRow } from '../LanguageRow';
import type { Dictionary } from '../i18n';
import { saveMyData } from '../myData';
import { errorText, isNetworkError } from '../errors';
import { Button, Pressable, ErrorText, colors, switchTouchTarget } from '../ui';

import { ProfileIcon } from './profile/ProfileIcon';
import { profileWords } from './profile/words';
import { consentWords } from './invib/consentWords';
import { appearanceWords } from './appearanceWords';
import { deleteAccountWords } from './deleteAccountWords';
import { themedStyles, useTheme } from '../theme';

function sessionEnded(api: ClientApi, cause: unknown) {
  return !api.signedIn || (cause instanceof ApiError && cause.status === 401);
}

// ClientApi.me has no signal parameter. Give this read its own transport,
// leaving all other requests on the shared client alone.
async function readSummary(
  api: ClientApi,
  signal: AbortSignal,
  locale: Locale,
  mode: 'load' | 'verify',
) {
  function preference(person: ClientPerson) {
    if (typeof person?.receiveVisitSummary === 'boolean') return person.receiveVisitSummary;
    // Older profiles default to on, but that default cannot confirm a write.
    if (mode === 'load' && person?.email && person.receiveVisitSummary === undefined) return true;
    throw new ApiError(502, 'Invalid visit summary preference');
  }

  const store = await import('../storage').then(
    ({ tokenStore }) => tokenStore,
    () => null,
  );
  if (signal.aborted) return;
  const token = await store?.get();
  if (signal.aborted) return;
  // Private browsing can leave the current session in memory only.
  if (!store || !token) return preference(await api.me());
  // restore() also sets the app-wide request language, even for an obsolete response.
  const response = await fetch(API_URL + '/v1/client/me', {
    signal,
    headers: {
      accept: 'application/json',
      'accept-language': locale,
      authorization: `Bearer ${token}`,
    },
  });
  const person = response.ok ? ((await response.json()) as ClientPerson) : null;
  const currentToken = await store.get();
  if (signal.aborted) return;
  // Another tab can clear storage while this tab still has a session in memory.
  if (!currentToken) return preference(await api.me());
  if (currentToken !== token) throw new ApiError(401, 'Session changed');
  if (!person) {
    if (response.status === 401) await store.set(null);
    throw new ApiError(response.status, response.statusText);
  }
  return preference(person);
}

type SettingsProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void | Promise<void>;
  onSignOut: () => Promise<void>;
  onSessionEnded: () => void;
  onAppearance: () => void;
  /** N25: "Zdjęcia w InVib" under "Zgody". */
  onInvibConsents?: () => void;
  onDeleteAccount: () => void;
  busy: ReadonlySet<string>;
  runAction: (key: string, action: () => Promise<void>) => Promise<void>;
};

export const ProfileSettings = memo(function ProfileSettings(props: SettingsProps) {
  const theme = useTheme();
  const { api, t, locale, onSessionEnded, busy, runAction } = props;
  // Task 97: "Download my data" (GDPR), as on the site.
  const [downloadError, setDownloadError] = useState<{ cause: unknown } | null>(null);
  const activeExport = useRef<symbol | null>(null);
  useLayoutEffect(
    () => () => {
      activeExport.current = null;
    },
    [api],
  );

  const downloadData = useCallback(async () => {
    if (activeExport.current) return;
    const request = Symbol();
    activeExport.current = request;
    const session = api.sessionId;
    try {
      const data = await withNetworkTimeout(api.exportData());
      if (activeExport.current !== request || api.sessionId !== session || !api.signedIn) return;
      // Only a real ISO calendar date can be used in the export filename.
      const date =
        typeof data?.exportedAt === 'string' ? data.exportedAt.split('T', 1)[0] : undefined;
      if (
        !date ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date
      )
        throw new ApiError(502, 'Invalid export date');
      await saveMyData(
        JSON.stringify(data, null, 2),
        myDataFileName(data),
        t.visits.downloadDataTitle,
      );
      if (activeExport.current === request && api.sessionId === session) setDownloadError(null);
    } catch (e) {
      if (activeExport.current !== request) return;
      if (!api.signedIn) return onSessionEnded();
      if (api.sessionId === session) setDownloadError({ cause: e });
    } finally {
      if (activeExport.current === request) activeExport.current = null;
    }
  }, [api, t, onSessionEnded]);

  const [signOutError, setSignOutError] = useState<{ cause: unknown } | null>(null);
  async function signOut() {
    try {
      await props.onSignOut();
    } catch (cause) {
      setSignOutError({ cause });
    }
  }

  const words = profileWords[locale];
  const [expanded, setExpanded] = useState(false);
  const exporting = busy.has('export');
  const leaving = busy.has('signOut');
  return (
    <>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={styles.heading}>
          {words.settings}
        </Text>
        <View style={styles.card}>
          <LanguageRow
            label={t.language}
            locale={locale}
            onLocale={(next) => withNetworkTimeout(Promise.resolve(props.onLocale(next)))}
            renderTrigger={({ open, busy, toggle, value }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.language}
                accessibilityValue={{ text: value }}
                accessibilityState={{ expanded: open, busy, disabled: busy }}
                aria-expanded={open}
                disabled={busy}
                onPress={toggle}
                style={styles.row}
              >
                <ProfileIcon name="language" />
                <Text style={styles.label}>{t.language}</Text>
                <Text style={styles.value}>{value}</Text>
                <Chevron open={open} />
              </Pressable>
            )}
          />
          <View style={styles.divider}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={appearanceWords[locale].title}
              accessibilityValue={{ text: theme }}
              onPress={props.onAppearance}
              style={styles.row}
            >
              <ProfileIcon name="appearance" />
              <Text style={styles.label}>{appearanceWords[locale].title}</Text>
              <Text style={styles.value}>{theme}</Text>
              <Chevron />
            </Pressable>
          </View>
          <View style={styles.divider}>
            <MarketAddress locale={locale} t={t} />
          </View>
          <MarketingSetting
            key={`${api.sessionId}-${locale}`}
            api={api}
            t={t}
            locale={locale}
            onSessionEnded={onSessionEnded}
          />
          <SummarySetting api={api} t={t} locale={locale} onSessionEnded={onSessionEnded} />
          <View style={styles.divider}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                downloadError
                  ? Platform.OS === 'web'
                    ? t.retry
                    : `${t.retry}: ${t.visits.downloadData}`
                  : t.visits.downloadData
              }
              accessibilityState={{ busy: exporting, disabled: exporting }}
              aria-busy={exporting}
              disabled={exporting}
              onPress={() => runAction('export', downloadData)}
              style={styles.row}
            >
              <ProfileIcon name="download" />
              <Text style={styles.label}>{downloadError ? t.retry : t.visits.downloadData}</Text>
              {exporting ? <ActivityIndicator color={colors.ink} /> : <Chevron />}
            </Pressable>
            {downloadError ? <ErrorText>{errorText(downloadError.cause, t)}</ErrorText> : null}
          </View>
          <View style={styles.divider}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.discovery.settings}
              accessibilityState={{ expanded }}
              aria-expanded={expanded}
              onPress={() => setExpanded(!expanded)}
              style={styles.row}
            >
              <ProfileIcon name="consents" />
              <Text style={styles.label}>{words.consents}</Text>
              <Chevron open={expanded} />
            </Pressable>
            {expanded && <Text style={styles.hint}>{t.visits.downloadDataHint}</Text>}
            {expanded && props.onInvibConsents && (
              <Pressable
                accessibilityRole="button"
                onPress={props.onInvibConsents}
                style={styles.row}
              >
                <Text style={styles.label}>{consentWords[locale].title}</Text>
                <Chevron />
              </Pressable>
            )}
          </View>
        </View>
      </View>
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={signOutError ? `${t.retry}: ${t.visits.signOut}` : t.visits.signOut}
          disabled={leaving}
          accessibilityState={{ busy: leaving, disabled: leaving }}
          aria-busy={leaving}
          style={[styles.card, styles.logout, { marginTop: 12 }]}
          onPress={() => runAction('signOut', signOut)}
        >
          {leaving ? (
            <ActivityIndicator color={colors.danger} />
          ) : (
            <Text style={styles.danger}>{signOutError ? t.retry : t.visits.signOut}</Text>
          )}
        </Pressable>
        {signOutError ? <ErrorText>{errorText(signOutError.cause, t)}</ErrorText> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={deleteAccountWords[locale].link}
          disabled={leaving}
          onPress={props.onDeleteAccount}
          style={[styles.logout, { marginTop: 6 }]}
        >
          <Text style={[styles.danger, { textAlign: 'center' }]}>
            {deleteAccountWords[locale].link}
          </Text>
        </Pressable>
      </View>
    </>
  );
});

// Opening favorites can remount settings while the previous switch is still saving.
const summaryWrites = new WeakMap<ClientApi, { session: number; result: Promise<ClientPerson> }>();

// Adding the refresh control on the first profile tab remounts the web scroll
// content. Hand off only a confirmed value during that same React commit.
const remountSummary = new WeakMap<ClientApi, { session: number; value: boolean }>();

const SummarySetting = memo(function SummarySetting({
  api,
  t,
  locale,
  onSessionEnded,
}: Pick<SettingsProps, 'api' | 't' | 'locale' | 'onSessionEnded'>) {
  useTheme();
  const words = profileWords[locale];
  const summaryErrorId = useId();
  const [summary, setSummary] = useState<boolean>();
  const [summaryError, setSummaryError] = useState<{ cause: unknown; next?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const current = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const session = api.sessionId;
  // A 401 can clear this session, but must never sign out its replacement.
  function obsolete(signal: AbortSignal) {
    return signal.aborted || (api.signedIn && api.sessionId !== session);
  }
  const loadSummary = useEffectEvent(async (signal: AbortSignal) => {
    const write = summaryWrites.get(api);
    if (write?.session === session) {
      // Even if the reply was lost, read the current preference after the write settles.
      await write.result.catch(() => undefined);
      if (signal.aborted || api.sessionId !== session) return;
    }
    return readSummary(api, signal, locale, 'load');
  });
  const endSession = useEffectEvent(onSessionEnded);
  const confirmedSummary = useEffectEvent(() => (pending || summaryError ? undefined : summary));
  useEffect(() => {
    const saved = remountSummary.get(api);
    if (!attempt && saved && saved.session === session && api.signedIn) {
      remountSummary.delete(api);
      setSummary(saved.value);
      return cleanup;
    }
    const request = new AbortController();
    current.current = request;
    setSummary(undefined);
    setSummaryError(undefined);
    setPending(false);
    withNetworkTimeout(loadSummary(request.signal))
      .then(
        (value) => {
          if (!obsolete(request.signal)) setSummary(value);
        },
        (cause) => {
          if (obsolete(request.signal)) return;
          if (sessionEnded(api, cause)) endSession();
          else setSummaryError({ cause });
        },
      )
      .finally(() => {
        request.abort();
        if (current.current === request) current.current = null;
      });
    return cleanup;

    function cleanup() {
      const value = confirmedSummary();
      if (!current.current && value !== undefined) {
        const confirmed = { session, value };
        remountSummary.set(api, confirmed);
        queueMicrotask(() => {
          if (remountSummary.get(api) === confirmed) remountSummary.delete(api);
        });
      }
      current.current?.abort();
      current.current = null;
    }
  }, [api, session, attempt]);

  const summaryMessage = summaryError ? errorText(summaryError.cause, t) : undefined;
  async function toggleSummary(next: boolean) {
    if (summary === undefined || current.current) return;
    const request = new AbortController();
    current.current = request;
    setPending(true);
    setSummaryError(undefined);
    setSummary(next);
    try {
      const write = { session, result: withNetworkTimeout(api.setReceiveVisitSummary(next)) };
      summaryWrites.set(api, write);
      const saved = await write.result.finally(() => {
        if (summaryWrites.get(api) === write) summaryWrites.delete(api);
      });
      if (saved?.receiveVisitSummary !== next)
        throw new ApiError(502, 'Unconfirmed visit summary preference');
    } catch (cause) {
      if (obsolete(request.signal)) return;
      if (sessionEnded(api, cause)) return onSessionEnded();
      let failure = cause;
      if (isNetworkError(cause)) {
        try {
          const saved = await withNetworkTimeout(
            readSummary(api, request.signal, locale, 'verify'),
          );
          if (obsolete(request.signal) || saved === next) return;
          if (saved === undefined) {
            setSummary(undefined);
            return;
          }
        } catch (error) {
          if (obsolete(request.signal)) return;
          if (sessionEnded(api, error)) return onSessionEnded();
          failure = error;
        }
      }
      setSummary(summary);
      setSummaryError({ cause: failure, next });
    } finally {
      request.abort();
      if (current.current === request) {
        current.current = null;
        setPending(false);
      }
    }
  }
  return (
    <View style={styles.divider}>
      <View
        role={summaryMessage ? 'group' : undefined}
        aria-describedby={summaryMessage ? summaryErrorId : undefined}
        style={styles.row}
      >
        <ProfileIcon name="summary" />
        <Text style={styles.label}>{words.summary}</Text>
        <Switch
          {...(Platform.OS === 'web' ? { activeThumbColor: colors.onAccent } : {})}
          trackColor={{ true: colors.accent, false: colors.placeholder }}
          thumbColor={(summary ?? true) ? colors.onAccent : colors.card}
          accessibilityRole={Platform.OS === 'web' ? undefined : 'switch'}
          style={Platform.OS === 'web' ? styles.webSwitch : switchTouchTarget}
          accessibilityHint={summaryMessage}
          accessibilityLabel={words.summary}
          accessibilityState={{
            checked: summary ?? true,
            disabled: pending || summary === undefined,
            busy: pending,
          }}
          value={summary ?? true}
          disabled={pending || summary === undefined}
          onValueChange={toggleSummary}
        />
      </View>
      {summaryMessage && <ErrorText nativeID={summaryErrorId}>{summaryMessage}</ErrorText>}
      {summaryError && (
        <Button
          kind="link"
          label={t.retry}
          a11yLabel={`${t.retry}: ${words.summary}`}
          onPress={() => {
            if (summaryError.next !== undefined) return void toggleSummary(summaryError.next);
            setSummaryError(undefined);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </View>
  );
});

type MarketingProps = Pick<SettingsProps, 'api' | 't' | 'locale' | 'onSessionEnded'>;

function MarketingSetting({ api, t, locale, onSessionEnded }: MarketingProps) {
  const words = profileWords[locale];
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ClientMarketingList>();
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const session = api.sessionId;
  const endSession = useEffectEvent(onSessionEnded);

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    withNetworkTimeout(api.marketingPreferences(locale, request.signal))
      .then((data) => {
        if (request.signal.aborted || api.sessionId !== session) return;
        setList(data);
      })
      .catch((cause) => {
        if (request.signal.aborted || (api.signedIn && api.sessionId !== session)) return;
        if (sessionEnded(api, cause)) return endSession();
        setFailure(errorText(cause, t));
      });
    return () => request.abort();
  }, [open, attempt, api, session, locale, t]);

  const [failedId, setFailedId] = useState<string>();
  async function change(item: ClientMarketingPreference, next: boolean) {
    if (saving || api.sessionId !== session) return;
    setSaving(item.customerId);
    setFailure(undefined);
    try {
      const saved = await withNetworkTimeout(
        api.setMarketingPreference(item.customerId, next, locale),
      );
      if (api.sessionId !== session) return;
      setList(
        (prev) =>
          prev && {
            ...prev,
            items: prev.items.map((row) => (row.customerId === saved.customerId ? saved : row)),
          },
      );
    } catch (cause) {
      if (api.signedIn && api.sessionId !== session) return;
      if (sessionEnded(api, cause)) return onSessionEnded();
      setFailedId(item.customerId);
      setFailure(errorText(cause, t));
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <View style={styles.divider}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={words.notifications}
        accessibilityState={{ expanded: open, disabled: !!saving }}
        aria-expanded={open}
        disabled={!!saving}
        style={styles.row}
        onPress={() => {
          setList(undefined);
          setFailure(undefined);
          setOpen(!open);
        }}
      >
        <Text style={styles.label}>{words.notifications}</Text>
        <Chevron open={open} />
      </Pressable>
      {open &&
        (list ? (
          <>
            <Text style={styles.hint}>{list.items.length ? list.text : words.noSalons}</Text>
            {list.items.map((item) => {
              const message = failedId === item.customerId ? failure : undefined;
              return (
                <View key={item.customerId}>
                  <View style={styles.row}>
                    <Text style={styles.label}>{item.salonName}</Text>
                    <Switch
                      {...(Platform.OS === 'web' ? { activeThumbColor: colors.card } : {})}
                      trackColor={{ true: colors.ink, false: colors.placeholder }}
                      thumbColor={colors.card}
                      accessibilityRole={Platform.OS === 'web' ? undefined : 'switch'}
                      style={Platform.OS === 'web' ? styles.webSwitch : switchTouchTarget}
                      accessibilityLabel={`${item.salonName}. ${list.text}`}
                      accessibilityHint={message}
                      accessibilityState={{
                        checked: item.granted,
                        disabled: !!saving,
                        busy: saving === item.customerId,
                      }}
                      disabled={!!saving}
                      value={item.granted}
                      onValueChange={(next) => void change(item, next)}
                    />
                  </View>
                  {message && <ErrorText>{message}</ErrorText>}
                </View>
              );
            })}
          </>
        ) : failure ? (
          <>
            <ErrorText>{failure}</ErrorText>
            <Button
              kind="link"
              label={t.retry}
              onPress={() => {
                setFailure(undefined);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        ) : (
          <ActivityIndicator accessibilityLabel={t.loading} color={colors.ink} />
        ))}
    </View>
  );
}

function Chevron({ open = false }: { open?: boolean }) {
  return (
    <Text aria-hidden style={styles.chevron}>
      {open ? '⌄' : '›'}
    </Text>
  );
}

const styles = themedStyles(() => ({
  // RN Web sizes the thumb from height. Keep the input's touch area larger.
  webSwitch: { height: 24, minHeight: 44, justifyContent: 'center' },
  heading: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    color: colors.muted,
    marginLeft: 4,
  },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  divider: { borderTopColor: colors.line, borderTopWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 9 },
  label: { ...wrapText, flex: 1, fontSize: 15, color: colors.ink },
  value: { ...wrapText, maxWidth: '44%', fontSize: 14, color: colors.muted },
  chevron: { fontSize: 21, color: colors.muted },
  hint: { ...wrapText, fontSize: 14, lineHeight: 20, color: colors.muted, paddingBottom: 14 },
  logout: { minHeight: 50, justifyContent: 'center', alignItems: 'center', paddingVertical: 10 },
  danger: { ...wrapText, fontSize: 15, fontWeight: '700', color: colors.danger },
}));
