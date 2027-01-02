import { phoneExample } from '../american';
import { usPhone } from '../phone';
import {
  FormSection,
  FormButton,
  FormGroup,
  FormScrollView as ScrollView,
} from '../FormScrollView';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Linking, useWindowDimensions, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  parseContact,
  type BusinessApi,
  type Contact,
  type Locale,
  type LoginCodeSent,
} from '../api';
import { WEB_URL } from '../config';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { LanguagePicker } from './LanguagePicker';
import { Button, colors, Heading } from '../ui';
import { themedStyles } from '../theme';

type Challenge = { contact: Contact; channel: LoginCodeSent['channel'] };
type SignInError = { logout: true } | { field: 'badContact' | 'badCode' } | { request: unknown };

function deliveryMessage({ contact, channel }: Challenge, t: Dictionary) {
  if ('email' in contact) return fill(t.signIn.sentEmail, { to: contact.email });
  return channel === 'sms'
    ? fill(t.signIn.sentSms, { to: usPhone(contact.phone) })
    : t.signIn.sentToInviteEmail;
}

/**
 * Sign-in without a password: email or phone from the invitation → 6-digit code.
 * New owners register on the website. Joining an existing team still requires an invitation.
 */
export function SignInScreen(props: {
  api: BusinessApi;
  offlineBanner?: boolean;
  failedLogout?: boolean;
  t: Dictionary;
  locale: Locale;
  localeError?: string;
  onLocale: (locale: Locale) => void;
  onSignedIn: () => void;
}) {
  const { api, t, locale } = props;
  const { fontScale } = useWindowDimensions();
  const [input, setInput] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<SignInError | null>(
    props.failedLogout ? { logout: true } : null,
  );
  const [pending, setPending] = useState<'send' | 'confirm' | null>(null);
  const inFlight = useRef(false);
  const busy = pending !== null;

  const contactInput = useRef<ComponentRef<typeof TextInput>>(null);
  const codeInput = useRef<ComponentRef<typeof TextInput>>(null);
  const returningToContact = useRef(false);
  useEffect(() => {
    if (challenge) codeInput.current?.focus();
    else if (returningToContact.current) {
      returningToContact.current = false;
      contactInput.current?.focus();
    }
  }, [challenge]);

  // After validation the keyboard and screen reader should return to the rejected field.
  useEffect(() => {
    if (error && 'field' in error) {
      (error.field === 'badCode' ? codeInput : contactInput).current?.focus();
    }
  }, [error]);

  async function send() {
    if (inFlight.current) return;
    const parsed = challenge?.contact ?? parseContact(input);
    if (!parsed) return setError({ field: 'badContact' });
    inFlight.current = true;
    setPending('send');
    setError(null);
    try {
      const sent = await api.requestCode(parsed, locale);
      if (sent?.channel !== 'email' && sent?.channel !== 'sms') {
        throw new ApiError(200, 'Invalid login code delivery channel');
      }
      setChallenge({ contact: parsed, channel: sent.channel });
      setCode('');
    } catch (e) {
      const invalidContact =
        !challenge &&
        e instanceof ApiError &&
        e.code === 'VALIDATION_ERROR' &&
        e.details.some(({ path }) => path === 'email' || path === 'phone');
      setError(invalidContact ? { field: 'badContact' } : { request: e });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function confirm() {
    if (inFlight.current || !challenge) return;
    if (code.length !== 6) return setError({ field: 'badCode' });
    inFlight.current = true;
    setPending('confirm');
    setError(null);
    try {
      await api.verifyCode(challenge.contact, code, locale);
      props.onSignedIn();
    } catch (e) {
      setError(
        e instanceof ApiError && (e.status === 400 || e.status === 410)
          ? { field: 'badCode' }
          : { request: e },
      );
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  const delivery = challenge ? deliveryMessage(challenge, t) : undefined;
  const invalid = error !== null && 'field' in error;
  const message =
    error &&
    (invalid
      ? phoneExample(t.signIn[error.field])
      : 'logout' in error
        ? t.error.generic
        : errorText(error.request, t) || (props.offlineBanner ? '' : t.error.network));
  const feedback = message ? (
    <Text nativeID="signin-error" role="alert" style={styles.error}>
      ! {message}
    </Text>
  ) : null;

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      {!challenge ? (
        <FormSection>
          <Heading>{t.signIn.title}</Heading>
          <FormGroup style={styles.field}>
            <TextInput
              ref={contactInput}
              accessibilityLabel={t.signIn.contact}
              accessibilityHint={message ?? undefined}
              editable={!busy}
              aria-invalid={invalid}
              aria-describedby={message ? 'signin-error' : undefined}
              placeholder={t.fieldHints.contact}
              placeholderTextColor={colors.muted}
              value={input}
              onChangeText={(value) => {
                setInput(value);
                setError(null);
              }}
              onSubmitEditing={send}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              inputMode="email"
              style={[styles.input, invalid && styles.invalid]}
            />
            {feedback}
          </FormGroup>
          <FormButton
            label={t.signIn.sendCode}
            onPress={send}
            busy={busy}
            disabled={!input.trim()}
          />
        </FormSection>
      ) : (
        <FormSection>
          <Text nativeID="signin-delivery" accessibilityLiveRegion="polite" style={styles.text}>
            {delivery}
          </Text>
          <FormGroup style={styles.field}>
            <TextInput
              ref={codeInput}
              accessibilityLabel={t.signIn.code}
              accessibilityHint={message || delivery}
              editable={!busy}
              aria-invalid={invalid}
              aria-describedby={message ? 'signin-error' : 'signin-delivery'}
              placeholder="000000"
              placeholderTextColor={colors.muted}
              value={code}
              onChangeText={(v) => {
                // Strip separators before limiting pasted codes to six digits.
                setCode(v.replace(/\D/g, '').slice(0, 6));
                setError(null);
              }}
              onSubmitEditing={confirm}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              inputMode="numeric"
              style={[
                styles.input,
                styles.code,
                fontScale >= 1.5 && { letterSpacing: 0 },
                invalid && styles.invalid,
              ]}
            />
            {feedback}
          </FormGroup>
          <FormButton
            label={t.signIn.confirm}
            onPress={confirm}
            busy={pending === 'confirm'}
            disabled={busy || code.length !== 6}
          />
          <View style={styles.links}>
            <Button
              kind="link"
              label={t.signIn.sendCode}
              onPress={send}
              busy={pending === 'send'}
              disabled={busy}
            />
            <Button
              kind="link"
              disabled={busy}
              label={t.signIn.otherContact}
              onPress={() => {
                if (inFlight.current) return;
                returningToContact.current = true;
                setChallenge(null);
                setError(null);
              }}
            />
            {'email' in challenge.contact && (
              <Button
                kind="link"
                accessibilityRole="link"
                label={t.signIn.createAccount}
                disabled={busy}
                onPress={async () => {
                  try {
                    await Linking.openURL(`${WEB_URL.replace(/\/+$/, '')}/${locale}/register`);
                  } catch (request) {
                    setError({ request });
                  }
                }}
              />
            )}
          </View>
        </FormSection>
      )}
      <LanguagePicker
        error={props.localeError}
        t={t}
        locale={locale}
        onLocale={props.onLocale}
        disabled={busy}
      />
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { flexGrow: 1, padding: 24, gap: 16, justifyContent: 'center', maxWidth: 480 },
  text: { color: colors.muted, fontSize: 16, lineHeight: 22 },
  links: {
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 8,
  },
  field: { gap: 4, minWidth: 0 },
  input: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    color: colors.ink,
  },
  error: { color: colors.danger, fontSize: 15 },
  invalid: { borderColor: colors.danger },
  code: { fontSize: 28, letterSpacing: 8, textAlign: 'center' },
}));
