import { useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { Locale, PromoQuote } from '../../api';
import { formatPrice } from '../../format';
import type { Dictionary } from '../../i18n';
import { KeyboardSafe, useKeyboardFooter } from '../../KeyboardSafe';
import { Card, colors, ErrorText, Pressable } from '../../ui';
import { promoDiscount, promoProblem, promoWords } from './promoWords';
import { SoftButton } from './SoftButton';
import type { useHoldPromo } from './useHoldPromo';
import { themedStyles } from '../../theme';

/** The field and its button: the keyboard always leaves both in view, with the error under them. */
function PromoField(props: {
  locale: Locale;
  value: string;
  problem: string;
  busy: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onApply: () => void;
}) {
  const words = promoWords[props.locale];
  const errorId = useId();
  const off = props.busy || props.disabled || !props.value.trim();
  return (
    <KeyboardSafe style={styles.group}>
      <View style={styles.field}>
        <TextInput
          accessibilityLabel={words.title}
          accessibilityHint={props.problem || undefined}
          aria-invalid={!!props.problem}
          aria-describedby={props.problem ? errorId : undefined}
          placeholder={words.placeholder}
          placeholderTextColor={colors.muted}
          value={props.value}
          editable={!props.disabled}
          autoFocus={props.autoFocus}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          spellCheck={false}
          maxLength={100}
          returnKeyType="done"
          onChangeText={props.onChange}
          onSubmitEditing={() => {
            if (!off) props.onApply();
          }}
          style={[styles.input, !!props.problem && styles.invalid]}
        />
        <SoftButton label={words.apply} disabled={off} onPress={props.onApply} />
      </View>
      {props.problem ? <ErrorText nativeID={errorId}>! {props.problem}</ErrorText> : null}
    </KeyboardSafe>
  );
}

/** The code before booking: a field, or the code already counted in the price. */
export function PromoCard(props: {
  promo: ReturnType<typeof useHoldPromo>;
  t: Dictionary;
  locale: Locale;
  disabled: boolean;
}) {
  const { promo, locale, disabled } = props;
  if (promo.applied)
    return (
      <AppliedPromo
        locale={locale}
        code={promo.applied}
        discount={promo.quote && promoDiscount(promo.quote, promo.quote.priceGrosze, locale)}
        loading={props.t.loading}
        problem={promo.problem}
        disabled={disabled}
        onRemove={promo.clear}
        friend={promo.quote?.referral ? promo.quote : undefined}
      />
    );
  return (
    <Card>
      <View style={styles.group}>
        <Text role="heading" aria-level={2} style={styles.title}>
          {promoWords[locale].title}
        </Text>
        <PromoField
          locale={locale}
          value={promo.code}
          problem={promo.problem}
          busy={promo.checking}
          disabled={disabled}
          onChange={promo.change}
          onApply={promo.apply}
        />
      </View>
    </Card>
  );
}

export function AppliedPromo(props: {
  locale: Locale;
  code: string;
  /** Missing while the server counts the price again. */
  discount: string | null;
  loading?: string;
  problem?: string;
  disabled?: boolean;
  onRemove?: () => void;
  /**
   * "Refer a friend": the code is a friend's personal code. `true` says so under the discount; the
   * server's quote also shows what the service costs with it (before booking).
   */
  friend?: PromoQuote | boolean;
}) {
  const words = promoWords[props.locale];
  const quote = typeof props.friend === 'object' ? props.friend : null;
  const money = (grosze: number) => formatPrice(grosze, quote!.currency, props.locale);
  return (
    <View style={quote ? styles.friend : null}>
      <AppliedCard {...props} />
      {quote ? (
        <Card>
          <View testID="friend-code-price">
            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>{words.servicePrice}</Text>
              <Text style={styles.priceValue}>{money(quote.priceGrosze)}</Text>
            </View>
            <View style={styles.priceRow}>
              <Text style={styles.priceLabel}>{words.friendDiscount}</Text>
              <Text style={[styles.priceValue, styles.discount]}>
                −{money(quote.discountGrosze)}
              </Text>
            </View>
            <View style={[styles.priceRow, styles.total]}>
              <Text style={[styles.priceLabel, styles.title]}>{words.servicePay}</Text>
              <Text style={[styles.priceValue, styles.title]}>{money(quote.totalGrosze)}</Text>
            </View>
          </View>
        </Card>
      ) : null}
    </View>
  );
}

function AppliedCard(props: Parameters<typeof AppliedPromo>[0]) {
  const words = promoWords[props.locale];
  return (
    <Card>
      <View testID="applied-promo" style={styles.applied}>
        <View style={styles.appliedText} role="status" aria-live="polite">
          <Text style={styles.title}>
            {words.title} {props.code}
          </Text>
          {props.discount === null ? (
            <Text style={styles.muted}>{props.loading}</Text>
          ) : (
            <Text style={styles.discount}>{props.discount}</Text>
          )}
          {props.friend ? <Text style={styles.muted}>{words.friendNote}</Text> : null}
        </View>
        {props.onRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={words.remove}
            accessibilityState={{ disabled: props.disabled }}
            disabled={props.disabled}
            onPress={props.onRemove}
            style={[styles.cross, props.disabled && { opacity: 0.6 }]}
          >
            <Text aria-hidden style={styles.crossText}>
              ×
            </Text>
          </Pressable>
        ) : null}
      </View>
      {props.problem ? <ErrorText>{props.problem}</ErrorText> : null}
    </Card>
  );
}

/** After booking: opens the window for a code the client forgot. */
export function PromoRow(props: { locale: Locale; disabled: boolean; onPress: () => void }) {
  const { have } = promoWords[props.locale];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={have}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, (props.disabled || pressed) && { opacity: 0.6 }]}
    >
      <Text style={[styles.title, styles.appliedText]}>{have}</Text>
      <Text aria-hidden style={styles.chevron}>
        ›
      </Text>
    </Pressable>
  );
}

/** No closing animation: iOS does not open another window while one is still leaving. */
export function PromoSheet(props: {
  t: Dictionary;
  locale: Locale;
  apply: (code: string) => Promise<void>;
  close: () => void;
}) {
  return (
    <Modal transparent onRequestClose={props.close}>
      <PromoForm {...props} />
    </Modal>
  );
}

function PromoForm({ t, locale, apply, close }: Parameters<typeof PromoSheet>[0]) {
  const { footer, inset } = useKeyboardFooter('modal');
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit() {
    // A second tap can come before the button is redrawn.
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem('');
    try {
      await apply(code.trim());
    } catch (error) {
      if (mounted.current) setProblem(promoProblem(error, t, locale));
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.overlay}
      behavior={Platform.OS === 'web' ? undefined : 'padding'}
    >
      <View ref={footer} style={{ maxHeight: '100%', paddingBottom: inset }}>
        <ScrollView
          ref={sheet}
          onLayout={() => {
            // The field and its button end the sheet: reveal both above the Android keyboard.
            if (Platform.OS === 'android') sheet.current?.scrollToEnd({ animated: false });
          }}
          keyboardShouldPersistTaps="handled"
          style={styles.sheet}
          contentContainerStyle={styles.content}
        >
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            testID="promo-sheet"
            style={styles.group}
          >
            <View style={styles.applied}>
              <Text role="heading" aria-level={2} style={styles.sheetTitle}>
                {promoWords[locale].title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.salon.closePhoto}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={close}
                style={styles.cross}
              >
                <Text aria-hidden style={styles.crossText}>
                  ×
                </Text>
              </Pressable>
            </View>
            <PromoField
              autoFocus
              locale={locale}
              value={code}
              problem={problem}
              busy={busy}
              onChange={(value) => {
                if (saving.current) return;
                setCode(value);
                setProblem('');
              }}
              onApply={() => void submit()}
            />
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = themedStyles(() => ({
  friend: { gap: 12 },
  group: { gap: 10 },
  field: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 120,
    minWidth: 0,
    minHeight: 46,
    // Leave room for fractional scroll offsets when the keyboard shrinks the viewport.
    ...(Platform.OS === 'web' && { scrollMarginBlock: 8 }),
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  invalid: { borderColor: colors.danger },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  applied: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  appliedText: { flex: 1, minWidth: 0, gap: 2 },
  discount: { fontSize: 15, fontWeight: '600', color: colors.success },
  muted: { fontSize: 14, color: colors.muted },
  priceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
  priceLabel: { flexGrow: 1, flexShrink: 1, flexBasis: 140, fontSize: 15, color: colors.ink },
  priceValue: { marginLeft: 'auto', fontSize: 15, color: colors.ink },
  total: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 4, paddingTop: 10 },
  cross: { alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  crossText: { fontSize: 22, color: colors.ink },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chevron: { fontSize: 22, color: colors.muted },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  sheetTitle: { flex: 1, minWidth: 0, fontSize: 21, fontWeight: '800', color: colors.ink },
}));
