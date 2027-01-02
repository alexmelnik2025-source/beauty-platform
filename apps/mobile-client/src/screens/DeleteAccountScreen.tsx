import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type AccountDeleted,
  type AccountDeletion,
  type ClientApi,
  type Locale,
} from '../api';
import { errorText, isCodeError } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  Button,
  Card,
  colors,
  ErrorText,
  FieldInput,
  Heading,
  LoadingCards,
  Pressable,
} from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { deletedText, deletionText } from './deleteAccount';
import { deleteAccountWords } from './deleteAccountWords';
import { wrapText } from './profile/text';
import { themedStyles } from '../theme';

/** The server works through every salon in one go. */
const DELETE_TIMEOUT_MS = 90_000;

/** "Delete account" (owner 01.01.2027): what goes and what stays, then "deleted". */
export function DeleteAccountScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  /** The account is gone; this screen stays until "Done". */
  onDeleted: () => void;
  onSessionEnded: () => void;
}) {
  const { api, t, locale, onBack } = props;
  const w = deleteAccountWords[locale];
  const [data, setData] = useState<AccountDeletion | null>(null);
  const [deleted, setDeleted] = useState<AccountDeleted | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  /** The code was sent: the client types it here. */
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [busy, setBusy] = useState<'delete' | 'send' | null>(null);
  const working = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const failed = useEffectEvent((cause: unknown) => {
    if (!api.signedIn) {
      props.onSessionEnded();
      onBack();
    } else setFailure(errorText(cause, t));
  });
  const load = useCallback(async () => {
    setFailure(null);
    setData(null);
    try {
      const next = await withNetworkTimeout(api.accountDeletion());
      if (live.current) setData(next);
    } catch (cause) {
      if (live.current) failed(cause);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  async function sendCode(email: string) {
    setBusy('send');
    setCodeError(undefined);
    setCode('');
    await withNetworkTimeout(api.requestCode(email, locale));
    if (live.current) setAsking(true);
  }

  async function run(work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setFailure(null);
    setChanged(false);
    try {
      await work();
    } catch (cause) {
      if (!live.current) return;
      if (!api.signedIn) {
        props.onSessionEnded();
        onBack();
      } else if (isCodeError(cause)) setCodeError(errorText(cause, t));
      else if (
        cause instanceof ApiError &&
        (cause.code === 'ACCOUNT_CHANGED' || cause.code === 'ACCOUNT_DELETION_BLOCKED')
      ) {
        setAsking(false);
        setChanged(true);
        await load();
      } else setFailure(errorText(cause, t));
    } finally {
      working.current = false;
      if (live.current) setBusy(null);
    }
  }

  const remove = (shown: AccountDeletion) =>
    run(async () => {
      if (shown.codeRequired && !asking) return sendCode(shown.email);
      setBusy('delete');
      setCodeError(undefined);
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), DELETE_TIMEOUT_MS);
      try {
        const result = await api.deleteAccount(
          shown.revision,
          asking ? code : undefined,
          stop.signal,
        );
        if (!live.current) return;
        setDeleted(result);
        props.onDeleted();
      } catch (cause) {
        // The sign-in stopped being recent while the client was reading.
        if (cause instanceof ApiError && cause.code === 'CONFIRMATION_REQUIRED')
          return await sendCode(shown.email);
        if (stop.signal.aborted) throw new TypeError('Network request timed out');
        throw cause;
      } finally {
        clearTimeout(timer);
      }
    });

  if (deleted) {
    const lines = deletedText(deleted.visits, locale);
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <View accessibilityLiveRegion="polite" style={styles.done}>
          <Heading centered>{w.done}</Heading>
          <View style={{ height: 6 }} />
          {lines.map((line) => (
            <Text key={line} style={styles.doneText}>
              {line}
            </Text>
          ))}
        </View>
        <Button label={w.ready} onPress={onBack} />
      </ScrollView>
    );
  }

  const text = data && deletionText(data, locale);
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.screen}
    >
      <View style={{ alignItems: 'flex-start', marginLeft: -8 }}>
        <Button
          kind="link"
          label={`‹ ${t.visits.profile}`}
          a11yLabel={t.visits.profile}
          onPress={onBack}
        />
      </View>
      <Heading>{w.title}</Heading>
      {changed ? <ErrorText>{w.changed}</ErrorText> : null}
      {!data || !text ? (
        failure ? (
          <>
            <ErrorText>{failure}</ErrorText>
            <Button label={t.retry} onPress={() => void load()} />
          </>
        ) : (
          <LoadingCards label={t.loading} />
        )
      ) : (
        <>
          {text.blockers.length > 0 && (
            <Rows rows={[{ key: 'blocked', title: w.blocked, lines: text.blockers }]} danger />
          )}
          {asking ? (
            <Card>
              <Text style={[styles.line, { marginBottom: 8 }]}>
                {fill(t.signIn.sent, { email: data.email })}
              </Text>
              <FieldInput
                error={codeError}
                accessibilityLabel={t.signIn.code}
                placeholder="000000"
                placeholderTextColor={colors.muted}
                editable={!busy}
                autoFocus
                value={code}
                onChangeText={(value) => {
                  setCode(value.replace(/\D/g, '').slice(0, 6));
                  setCodeError(undefined);
                }}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                inputMode="numeric"
                style={styles.code}
              />
              <Button
                kind="link"
                label={t.signIn.resend}
                busy={busy === 'send'}
                disabled={busy !== null}
                onPress={() => void run(() => sendCode(data.email))}
              />
            </Card>
          ) : (
            <>
              {text.money.length > 0 && <Rows rows={text.money} warm saveCode={w.saveCode} />}
              <Rows rows={text.details} />
            </>
          )}
          <View style={styles.actions}>
            {failure ? <ErrorText>{failure}</ErrorText> : null}
            <Button label={w.keep} disabled={busy === 'delete'} onPress={onBack} />
            <DangerButton
              label={w.forever}
              busy={busy !== null}
              disabled={text.blockers.length > 0 || (asking && code.length !== 6)}
              onPress={() => void remove(data)}
            />
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Rows(props: {
  rows: ReturnType<typeof deletionText>['money'];
  warm?: boolean;
  danger?: boolean;
  saveCode?: string;
}) {
  const { rows, warm, danger } = props;
  const [beforeCode, afterCode] = (props.saveCode ?? '').split('{code}');
  const line = [styles.line, warm && { color: colors.warm }];
  return (
    <View
      style={[
        styles.card,
        warm && { backgroundColor: colors.warmSurface, borderColor: colors.warmBorder },
        danger && { borderColor: colors.danger },
      ]}
    >
      {rows.map((row, i) => (
        <View key={row.key} style={[styles.row, i > 0 && styles.divider]}>
          <Text style={[styles.rowTitle, danger && { color: colors.danger }]}>{row.title}</Text>
          {row.lines.map((text, n) => (
            <Text key={n} style={line}>
              {text}
            </Text>
          ))}
          {row.code ? (
            <Text selectable style={line}>
              {beforeCode}
              <Text style={{ fontWeight: '700' }}>{row.code.replace(' ', '\u00a0')}</Text>
              {afterCode}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function DangerButton(props: {
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const off = props.busy || props.disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: props.busy }}
      aria-busy={props.busy}
      disabled={off}
      onPress={props.onPress}
      style={[styles.danger, off && { opacity: 0.6 }]}
    >
      <Text style={styles.dangerText}>{props.label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { flexGrow: 1, width: '100%', padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 2,
  },
  row: { paddingVertical: 13, gap: 3 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  rowTitle: { ...wrapText, fontSize: 16, fontWeight: '700', color: colors.ink },
  line: { ...wrapText, fontSize: 15, lineHeight: 20, color: colors.muted },
  code: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingVertical: 12,
    fontSize: 26,
    letterSpacing: 6,
    textAlign: 'center',
    color: colors.ink,
    minWidth: 0,
  },
  actions: { marginTop: 'auto', paddingTop: 12, gap: 12 },
  danger: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.card,
  },
  dangerText: {
    ...wrapText,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.danger,
  },
  done: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  doneText: { ...wrapText, fontSize: 16, textAlign: 'center', color: colors.muted },
}));
