import { useLargeText } from './useLargeText';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { KeyboardSafe } from '../KeyboardSafe';
import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentRef,
  type ComponentPropsWithRef,
} from 'react';
import { AccessibilityInfo, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { ApiError, parseEmail, type ClientApi, type ClientPerson, type Locale } from '../api';
import { countdown } from '../booking';
import { parseInstant } from '../format';
import { errorText, formFailure, isNetworkError, isCodeError, validationField } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { LanguageRow } from '../LanguageRow';
import type { RecentSalon } from '../recent';
import { RecentSalons } from './RecentSalons';
import { Button, colors, ErrorText, Heading } from '../ui';
import { themedStyles, useTheme } from '../theme';

function SignInField({
  error,
  requestError,
  style,
  ...props
}: ComponentPropsWithRef<typeof TextInput> & {
  error?: string;
  requestError?: string;
}) {
  const errorId = useId();
  const requestId = useId();
  const descriptions = [error && errorId, requestError && requestId].filter(Boolean).join(' ');
  return (
    <View style={styles.field}>
      <TextInput
        {...props}
        blurOnSubmit={false}
        aria-invalid={Boolean(error)}
        aria-describedby={descriptions || undefined}
        accessibilityHint={[error, requestError].filter(Boolean).join(' ') || undefined}
        style={[styles.input, style, error && styles.invalid]}
      />
      {error ? <ErrorText nativeID={errorId}>! {error}</ErrorText> : null}
      {requestError ? <ErrorText nativeID={requestId}>{requestError}</ErrorText> : null}
    </View>
  );
}

/**
 * Sign-in without a password or an account: the email the client books with → 6-digit code.
 * The same visits as on the web ("Moje wizyty"), found by that email in every salon.
 */
type SignInProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  /** Opens the catalogue of salons (no sign-in needed). */
  /** Task 180b: opens the catalogue, with what the client typed in "Czego szukasz?". */
  onFindSalon: (query?: string) => void;
  /** Task 370: opens the catalogue with "Otwarte teraz" on. */
  onOpenNow: () => void;
  /** Task 379: the catalogue with the best rated salons first. */
  onBestRated: () => void;
  /** Task Q3: "Sklep" — a quiet link under "Znajdź salon". */
  onShop: () => void;
  /** Task 402: "Ostatnio oglądane" — the salons opened last on this device. */
  recent?: RecentSalon[];
  onOpenRecent?: (salon: RecentSalon) => void;
  /** Task 414: "Wyczyść listę". */
  onClearRecent?: () => void;
  onSignedIn: (person: ClientPerson) => void;
  /** The email the client just booked with (from the booking in the app). */
  initialEmail?: string;
};

const emptyRecent: RecentSalon[] = [];
const noop = () => {};

export function SignInScreen(props: SignInProps) {
  const { api, t, locale } = props;
  const large = useLargeText();
  const textStyle = [styles.text, large && { lineHeight: undefined }];
  const [what, setWhat] = useState('');
  // Task 370: how many salons are open right now; the button is there only when some are.
  const [openNowCount, setOpenNowCount] = useState(0);

  useEffect(() => {
    let alive = true;
    api
      .directory({ page: 1, pageSize: 1 })
      .then((res) => {
        if (alive) setOpenNowCount(res.openNowCount);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [api]);

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.brand}>{t.appTitle.toUpperCase()}</Text>
      {/* Task 180b: the client looks for a salon first; signing in is only needed for "Moje wizyty". */}
      <View role="group" aria-label={t.catalog.searchGo} style={styles.search}>
        <Text style={textStyle}>{t.catalog.startLead}</Text>
        {large && <Text style={textStyle}>{t.catalog.search}</Text>}
        <KeyboardSafe embedded>
          <TextInput
            accessibilityLabel={t.catalog.startSearch}
            placeholder={large ? undefined : t.catalog.search}
            placeholderTextColor={colors.muted}
            value={what}
            onChangeText={setWhat}
            onSubmitEditing={() => props.onFindSalon(what.trim())}
            autoCorrect={false}
            inputMode="search"
            style={styles.input}
          />
        </KeyboardSafe>
        <Button label={t.catalog.searchGo} onPress={() => props.onFindSalon(what.trim())} />
        {openNowCount > 0 ? (
          <Button
            kind="secondary"
            label={`● ${t.catalog.openNow} (${openNowCount})`}
            a11yLabel={`${t.catalog.openNow} (${openNowCount})`}
            onPress={props.onOpenNow}
          />
        ) : null}
        {/* Task 379: the catalogue with the best rated salons first. */}
        <Button kind="secondary" label={t.catalog.bestRated} onPress={props.onBestRated} />
      </View>
      <RecentSalons
        t={t}
        recent={props.recent ?? emptyRecent}
        onOpen={props.onOpenRecent ?? noop}
        onClear={props.onClearRecent ?? noop}
      />
      <SignInForm
        api={api}
        t={t}
        locale={locale}
        initialEmail={props.initialEmail}
        onSignedIn={props.onSignedIn}
      />
      <Button kind="secondary" label={t.catalog.title} onPress={() => props.onFindSalon()} />
      <Button kind="link" label={t.shop.entry} onPress={props.onShop} />
      <LanguageRow label={t.language} locale={locale} onLocale={props.onLocale} />
    </ScrollView>
  );
}

function CodeTimer({ expiresAt }: { expiresAt: string }) {
  const large = useLargeText();
  const textStyle = [styles.text, large && { lineHeight: undefined }];
  const [time, setTime] = useState(() => countdown(expiresAt));
  useEffect(() => {
    if (Date.parse(expiresAt) <= Date.now()) return;
    const timer = setInterval(() => {
      setTime(countdown(expiresAt));
      if (Date.parse(expiresAt) <= Date.now()) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return (
    <Text accessible role="timer" aria-live="off" style={textStyle}>
      {time}
    </Text>
  );
}

export const SignInForm = memo(function SignInForm(
  props: Pick<SignInProps, 'api' | 't' | 'locale' | 'initialEmail' | 'onSignedIn'> & {
    booking?: boolean;
  },
) {
  useTheme();
  const { api, t, locale } = props;
  const large = useLargeText();
  const textStyle = [styles.text, large && { lineHeight: undefined }];
  const [input, setInput] = useState(props.initialEmail ?? '');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [elapsedExpiry, setElapsedExpiry] = useState<string | null>(null);
  useEffect(() => {
    if (!expiresAt) return;
    const timeout = setTimeout(
      () => setElapsedExpiry(expiresAt),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [expiresAt]);
  const waitingToResend = expiresAt !== null && expiresAt !== elapsedExpiry;
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [fieldIssue, setFieldIssue] = useState<{
    reason: 'badEmail' | 'badCode' | ApiError;
  } | null>(null);
  const reason = fieldIssue?.reason;
  const codeWasRejected = reason === 'badCode' || reason instanceof ApiError;
  const fieldError = typeof reason === 'string' ? t.signIn[reason] : reason && errorText(reason, t);
  const [requestIssue, setRequestIssue] = useState<{
    error: unknown;
    action: 'send' | 'confirm';
  } | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [activeRequest, setActiveRequest] = useState<'send' | 'confirm' | null>(null);
  const busy = activeRequest !== null;

  const focusAfterSend = useRef(false);
  const previousRecipient = useRef(sentTo);
  useEffect(() => {
    const changedField = previousRecipient.current !== sentTo;
    if (
      !busy &&
      (changedField || focusAfterSend.current || fieldIssue || requestIssue) &&
      field.current
    ) {
      focusAfterSend.current = false;
      previousRecipient.current = sentTo;
      field.current.focus();
      if (Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(field.current, 'focus');
    }
  }, [fieldIssue, requestIssue, sentTo, busy]);

  function rejectEmail() {
    setSentTo('');
    setCode('');
    setExpiresAt(null);
    setFieldIssue({ reason: 'badEmail' });
  }

  async function send(email = parseEmail(input)) {
    if (submitting.current || (sentTo && waitingToResend)) return;
    setRequestIssue(null);
    if (
      !email ||
      email.length > 254 ||
      email.includes('..') ||
      email.startsWith('.') ||
      email.includes('.@') ||
      email.includes('@.') ||
      email
        .split('@')[1]
        ?.split('.')
        .some((label) => !label || label.startsWith('-') || label.endsWith('-'))
    )
      return setFieldIssue({ reason: 'badEmail' });
    submitting.current = true;
    setActiveRequest('send');
    try {
      const { codeExpiresAt } = await withNetworkTimeout(api.requestCode(email, locale));
      setExpiresAt(Number.isFinite(parseInstant(codeExpiresAt)) ? codeExpiresAt : null);
      focusAfterSend.current = true;
      setFieldIssue(null);
      setSentTo(email);
      setCode('');
    } catch (e) {
      if (validationField(e, ['email'])) rejectEmail();
      else setRequestIssue({ error: e, action: 'send' });
    } finally {
      submitting.current = false;
      setActiveRequest(null);
    }
  }

  async function confirm() {
    if (submitting.current || codeWasRejected) return;
    setRequestIssue(null);
    if (code.length !== 6) return setFieldIssue({ reason: 'badCode' });
    setFieldIssue(null);
    submitting.current = true;
    setActiveRequest('confirm');
    try {
      const person = await withNetworkTimeout(api.verifyCode(sentTo, code, locale));
      if (!mounted.current) return;
      if (
        typeof person?.id !== 'string' ||
        !person.id.trim() ||
        typeof person.email !== 'string' ||
        !parseEmail(person.email) ||
        typeof person.locale !== 'string' ||
        !person.locale.trim()
      )
        throw new ApiError(502, 'Incomplete client profile');
      props.onSignedIn(person);
    } catch (e) {
      if (e instanceof ApiError && isCodeError(e)) {
        if (e.code !== 'INVALID_CODE') setExpiresAt(null);
        setFieldIssue({ reason: e });
      } else if (validationField(e, ['email'])) rejectEmail();
      else if (validationField(e, ['code'])) setFieldIssue({ reason: 'badCode' });
      else {
        if (isNetworkError(e)) setExpiresAt(null);
        setRequestIssue({ error: e, action: 'confirm' });
      }
      submitting.current = false;
      setActiveRequest(null);
    }
  }

  const failure =
    requestIssue &&
    formFailure(requestIssue.error, t, () => {
      if (requestIssue.action === 'send') void send(sentTo || parseEmail(input));
      else void confirm();
    });

  const retry = failure?.retry ? (
    <Button kind="secondary" label={t.retry} onPress={failure.retry} disabled={busy} />
  ) : null;

  return (
    <>
      <Heading>{props.booking ? t.signIn.confirm : t.signIn.title}</Heading>
      {!sentTo ? (
        <>
          <Text style={textStyle}>{props.booking ? t.book.signInToBook : t.signIn.subtitle}</Text>
          <KeyboardSafe embedded style={{ gap: 16 }}>
            <SignInField
              key="email"
              ref={field}
              error={fieldError}
              requestError={failure?.message}
              accessibilityLabel={t.signIn.email}
              placeholder={t.signIn.email}
              placeholderTextColor={colors.muted}
              editable={!busy}
              value={input}
              onChangeText={(value) => {
                setInput(value);
                setRequestIssue(null);
                setFieldIssue(null);
              }}
              onSubmitEditing={() => void send()}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              inputMode="email"
            />
            {retry}
            <Button
              label={t.signIn.sendCode}
              onPress={() => void send()}
              busy={busy}
              disabled={!input.trim()}
            />
          </KeyboardSafe>
        </>
      ) : (
        <>
          <Text style={textStyle}>{fill(t.signIn.sent, { email: sentTo })}</Text>
          {expiresAt ? <CodeTimer key={expiresAt} expiresAt={expiresAt} /> : null}
          <KeyboardSafe embedded style={{ gap: 16 }}>
            <SignInField
              key="code"
              ref={field}
              error={fieldError}
              requestError={failure?.message}
              accessibilityLabel={t.signIn.code}
              placeholder="000000"
              placeholderTextColor={colors.muted}
              editable={!busy}
              value={code}
              onChangeText={(value) => {
                const digits = value.replace(/\D/g, '').slice(0, 6);
                if (digits === code) return;
                setCode(digits);
                setFieldIssue(null);
                setRequestIssue(null);
              }}
              onSubmitEditing={confirm}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              inputMode="numeric"
              style={[styles.code, large && { letterSpacing: 0, paddingHorizontal: 4 }]}
            />
            {retry}
            <Button
              label={t.signIn.confirm}
              onPress={confirm}
              busy={activeRequest === 'confirm'}
              disabled={busy || codeWasRejected || code.length !== 6}
            />
          </KeyboardSafe>
          <View style={[styles.row, large && { flexDirection: 'column' }]}>
            <Button
              kind="link"
              label={t.signIn.resend}
              busy={activeRequest === 'send'}
              disabled={busy || waitingToResend}
              onPress={() => void send(sentTo)}
            />
            <Button
              kind="link"
              label={t.signIn.otherEmail}
              disabled={busy}
              onPress={() => {
                setSentTo('');
                setFieldIssue(null);
                setRequestIssue(null);
              }}
            />
          </View>
        </>
      )}
    </>
  );
});

const styles = themedStyles(() => ({
  search: {
    gap: 10,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  screen: {
    flexGrow: 1,
    width: '100%',
    padding: 24,
    gap: 16,
    justifyContent: 'center',
    maxWidth: 480,
  },
  brand: { color: colors.accent, fontSize: 14, fontWeight: '700', letterSpacing: 2 },
  text: { color: colors.muted, fontSize: 16, lineHeight: 22 },
  field: { gap: 4 },
  invalid: { borderColor: colors.danger },
  input: {
    minHeight: 44,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    color: colors.ink,
  },
  code: { fontSize: 28, letterSpacing: 8, textAlign: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
}));
