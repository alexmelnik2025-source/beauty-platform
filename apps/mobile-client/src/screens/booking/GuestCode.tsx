import { useEffect, useId, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Text, TextInput, View } from 'react-native';
import type { Locale } from '../../api';
import { countdown } from '../../booking';
import { fill, type Dictionary } from '../../i18n';
import { KeyboardSafe } from '../../KeyboardSafe';
import { themedStyles } from '../../theme';
import { Button, colors, ErrorText } from '../../ui';
import { useLargeText } from '../useLargeText';
import { guestWords } from './guestWords';

const LENGTH = 6;
/** A code is on its way: another one is offered after this long. */
export const RESEND_MS = 30_000;

/** "Wpisz kod": the sixth digit books the visit, there is no button to press. */
export function GuestCode(props: {
  t: Dictionary;
  locale: Locale;
  email: string;
  code: string;
  error?: string;
  busy: boolean;
  /** When the next code can be asked for; 0 = now. */
  resendAt: number;
  onCode: (code: string) => void;
  onResend: () => void;
  /** The held visit. */
  children: ReactNode;
}) {
  const { t, locale, code, error, busy, resendAt } = props;
  const words = guestWords[locale];
  const large = useLargeText();
  const fluid = large && { lineHeight: undefined };
  const errorId = useId();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const waiting = now < resendAt;
  useEffect(() => {
    setNow(Date.now());
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  // The keyboard opens with the step, and again after a wrong code.
  useEffect(() => {
    if (busy || !input.current) return;
    input.current.focus();
    if (error && Platform.OS !== 'web')
      AccessibilityInfo.sendAccessibilityEvent(input.current, 'focus');
  }, [busy, error]);

  return (
    <View style={{ gap: 14 }}>
      <Text style={[styles.muted, fluid]}>{fill(t.book.codeLead, { email: props.email })}</Text>
      <KeyboardSafe embedded style={{ gap: 6 }}>
        <View>
          {large ? null : (
            <View aria-hidden style={styles.boxes}>
              {Array.from({ length: LENGTH }, (_, index) => (
                <View
                  key={index}
                  style={[
                    styles.box,
                    focused && index === Math.min(code.length, LENGTH - 1) && styles.active,
                    !!error && styles.invalid,
                  ]}
                >
                  <Text style={styles.digit}>{code[index] ?? ''}</Text>
                </View>
              ))}
            </View>
          )}
          {/* One field over the boxes: a code from the message is filled in or pasted at once. */}
          <TextInput
            ref={input}
            accessibilityLabel={t.book.codeTitle}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            accessibilityHint={error}
            editable={!busy}
            value={code}
            onChangeText={(value) => {
              const digits = value.replace(/\D/g, '').slice(0, LENGTH);
              if (digits !== code) props.onCode(digits);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            inputMode="numeric"
            caretHidden={!large}
            style={large ? [styles.plain, !!error && styles.invalid] : styles.cover}
          />
        </View>
        {error ? <ErrorText nativeID={errorId}>! {error}</ErrorText> : null}
      </KeyboardSafe>
      {busy ? (
        <Text role="status" aria-live="polite" style={[styles.muted, fluid]}>
          {t.loading}
        </Text>
      ) : null}
      {props.children}
      {waiting ? (
        <Text style={[styles.strong, fluid]}>
          {fill(words.resendIn, { time: countdown(new Date(resendAt).toISOString(), now) })}
        </Text>
      ) : (
        <View style={styles.resend}>
          <Button kind="link" label={t.book.resend} disabled={busy} onPress={props.onResend} />
        </View>
      )}
      <View style={styles.note}>
        <Text style={[styles.noteText, fluid]}>{words.codeBooks}</Text>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  muted: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  strong: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  boxes: { flexDirection: 'row', gap: 8 },
  box: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.field,
    backgroundColor: colors.card,
  },
  active: { borderWidth: 2, borderColor: colors.ink },
  invalid: { borderColor: colors.danger },
  digit: { color: colors.ink, fontSize: 24, fontWeight: '700' },
  cover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    fontSize: 16,
    color: 'transparent',
    backgroundColor: 'transparent',
    borderRadius: 12,
    textAlign: 'center',
  },
  plain: {
    minHeight: 56,
    minWidth: 0,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.field,
    backgroundColor: colors.card,
    color: colors.ink,
    fontSize: 24,
    padding: 8,
    textAlign: 'center',
  },
  resend: { flexDirection: 'row', marginLeft: -8 },
  note: { padding: 14, borderRadius: 12, backgroundColor: colors.soft },
  noteText: { color: colors.ink, fontSize: 14, lineHeight: 20 },
}));
