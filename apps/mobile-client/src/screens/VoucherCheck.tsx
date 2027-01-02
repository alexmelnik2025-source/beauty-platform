import { wrapText } from './profile/text';
import { KeyboardSafe, useKeyboardFooter } from '../KeyboardSafe';
import { usCardWords } from './voucher/usCardWords';
import { useLargeText } from './useLargeText';
import { SalonAction } from './SalonAction';
import { type ComponentRef, memo, useEffect, useId, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, ClientApi, type Locale, type PublicGiftVoucher } from '../api';
import { API_URL } from '../config';
import { tokenStore } from '../storage';
import { errorText } from '../errors';
import { formatPrice, salonTag } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, Pressable, colors, ErrorText } from '../ui';
import { compactVoucherCode, voucherLookupCode, voucherStatus } from '../voucherCode';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { themedStyles, useTheme } from '../theme';

export { voucherLookupCode };

function hasVoucherDetails(voucher: PublicGiftVoucher | null, lookupCode: string): boolean {
  if (
    !voucher ||
    typeof voucher.code !== 'string' ||
    compactVoucherCode(voucher.code) !== compactVoucherCode(lookupCode)
  )
    return false;
  const { amountGrosze, balanceGrosze, currency, status, validUntil } = voucher;
  if (
    !Number.isSafeInteger(amountGrosze) ||
    amountGrosze <= 0 ||
    !Number.isSafeInteger(balanceGrosze) ||
    balanceGrosze < 0 ||
    balanceGrosze > amountGrosze ||
    typeof currency !== 'string' ||
    !/^[a-z]{3}$/i.test(currency)
  )
    return false;

  // Only an explicit null means no expiry. Date would roll February 30 into March.
  if (validUntil !== null) {
    if (typeof validUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return false;
    const day = new Date(validUntil + 'T00:00:00Z');
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== validUntil)
      return false;
  }

  // The server determines expiry in the salon's time zone.
  switch (status) {
    case 'active':
      return balanceGrosze > 0;
    case 'expired':
      return balanceGrosze > 0 && validUntil !== null;
    case 'used':
      return balanceGrosze === 0;
    case 'cancelled':
      return true;
    default:
      return false;
  }
}

/** "17 lutego 2027": a voucher may be valid into the next year, so the year is shown. */
function dayWithYear(date: string, tag: string): string {
  return new Intl.DateTimeFormat(tag, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(date + 'T00:00:00Z'));
}

export function VoucherResult({
  voucher,
  t,
  locale,
  timeZone,
}: {
  voucher: PublicGiftVoucher;
  /** The salon's: the date reads the American way in the USA. */
  timeZone?: string;
  t: Dictionary;
  locale: Locale;
}) {
  const large = useLargeText();
  const money = (value: number) => formatPrice(value, voucher.currency, locale);
  const v = t.voucherCheck;
  const percent =
    voucher.amountGrosze > 0
      ? Math.max(0, Math.min(100, (100 * voucher.balanceGrosze) / voucher.amountGrosze))
      : 0;
  return (
    <View role="status" aria-live="polite" style={styles.result}>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text style={[styles.small, large && wrapText]}>{v.remaining}</Text>
        <Text style={[styles.amount, large && { ...wrapText, fontSize: 28 }]}>
          {money(voucher.balanceGrosze)}
        </Text>
        <Text style={[styles.small, large && wrapText]}>
          {fill(v.total, { amount: money(voucher.amountGrosze) })}
        </Text>
      </View>
      <View
        role="progressbar"
        accessibilityLabel={v.remaining}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        style={styles.bar}
      >
        <View style={{ width: `${percent}%`, height: 8, backgroundColor: colors.ink }} />
      </View>
      <View style={[styles.meta, large && { flexDirection: 'column' }]}>
        <Text
          style={[
            styles.status,
            voucher.status === 'active' && styles.active,
            voucher.status === 'expired' && { color: colors.danger },
          ]}
        >
          {voucherStatus(voucher.status, t)}
        </Text>
        <Text style={[styles.small, large && wrapText]}>
          {voucher.validUntil
            ? fill(v.validUntil, {
                date: dayWithYear(voucher.validUntil, salonTag(locale, timeZone)),
              })
            : voucher.neverExpires
              ? usCardWords[locale].noExpiration
              : v.noEnd}
        </Text>
      </View>
      {voucher.status === 'active' && (
        <Text style={[styles.small, large && wrapText]}>{v.payAtSalon}</Text>
      )}
    </View>
  );
}

type VoucherProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  /** The salon's: dates read the American way in the USA. */
  timeZone?: string;
};

export const VoucherCheck = memo(function VoucherCheck(props: VoucherProps) {
  useTheme();
  const [open, setOpen] = useState(false);
  const { t } = props;
  return (
    <>
      <SalonAction
        icon="gift"
        title={t.salon.voucherTitle}
        hint={t.salon.voucherHint}
        onPress={() => setOpen(true)}
      />
      {open && (
        <Modal transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <VoucherForm key={props.slug} {...props} close={() => setOpen(false)} />
        </Modal>
      )}
    </>
  );
});

function VoucherForm({
  api,
  t,
  locale,
  slug,
  timeZone,
  close,
}: VoucherProps & { close: () => void }) {
  const { footer, inset } = useKeyboardFooter('modal');
  const pending = useRef<symbol | null>(null);
  const reader = useRef<ClientApi | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    reader.current = new ClientApi(API_URL, tokenStore, (url, init) =>
      fetch(url, { ...init, signal: controller.signal }),
    );
    return () => {
      pending.current = null;
      reader.current = null;
      controller.abort();
    };
  }, [api]);
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const errorId = useId();
  const large = useLargeText();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalidCode, setInvalidCode] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | 'invalidResponse' | null>(null);
  const error =
    failure === 'invalidResponse' ? t.error.generic : failure ? errorText(failure.cause, t) : '';
  const [voucher, setVoucher] = useState<PublicGiftVoucher | null>(null);

  async function check() {
    if (!reader.current || !code.trim() || pending.current) return;
    const lookupCode = voucherLookupCode(code);
    if (!lookupCode) {
      setInvalidCode(true);
      field.current?.focus();
      return;
    }
    const current = Symbol();
    pending.current = current;
    setBusy(true);
    setFailure(null);
    setInvalidCode(false);
    try {
      const result = await withNetworkTimeout(reader.current.voucherBalance(slug, lookupCode));
      if (current !== pending.current) return;
      if (hasVoucherDetails(result, lookupCode)) setVoucher(result);
      else setFailure('invalidResponse');
    } catch (err) {
      if (current !== pending.current) return;
      if (err instanceof ApiError && err.status === 404) {
        setInvalidCode(true);
        setVoucher(null);
        field.current?.focus();
      } else setFailure({ cause: err });
    } finally {
      if (current === pending.current) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const message = invalidCode ? t.voucherCheck.notFound : error;
  const v = t.voucherCheck;
  return (
    <KeyboardAvoidingView
      style={styles.overlay}
      behavior={Platform.OS === 'web' ? undefined : 'padding'}
    >
      <View ref={footer} style={{ maxHeight: '100%', paddingBottom: inset }}>
        <ScrollView
          ref={sheet}
          onLayout={() => {
            // At large sizes the error and action can fill the viewport. Let KeyboardSafe prioritize the input.
            if (!large && Platform.OS === 'android' && field.current?.isFocused()) {
              sheet.current?.scrollToEnd({ animated: false });
            }
          }}
          keyboardShouldPersistTaps="handled"
          style={styles.sheet}
          contentContainerStyle={styles.content}
        >
          <View style={styles.handle} />
          <View style={styles.titleRow}>
            <Text role="heading" aria-level={2} style={[styles.title, large && wrapText]}>
              {v.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={v.close}
              onPress={close}
              style={styles.close}
            >
              <Text allowFontScaling={false} style={styles.cross}>
                ×
              </Text>
            </Pressable>
          </View>
          {voucher ? (
            <>
              <VoucherResult voucher={voucher} t={t} locale={locale} timeZone={timeZone} />
              <Button
                kind="secondary"
                label={v.another}
                onPress={() => {
                  setVoucher(null);
                  setCode('');
                }}
              />
            </>
          ) : (
            <>
              <Text style={[styles.small, large && wrapText]}>{v.hint}</Text>
              <KeyboardSafe style={{ gap: 10 }}>
                <TextInput
                  ref={field}
                  autoFocus
                  blurOnSubmit={!large}
                  aria-invalid={invalidCode}
                  aria-describedby={message ? errorId : undefined}
                  accessibilityLabel={t.voucherCheck.code}
                  accessibilityHint={message || undefined}
                  placeholder="ABCD-EFGH"
                  placeholderTextColor={colors.muted}
                  value={code}
                  onChangeText={(value) => {
                    pending.current = null;
                    setCode(value);
                    setBusy(false);
                    setVoucher(null);
                    setFailure(null);
                    setInvalidCode(false);
                  }}
                  onSubmitEditing={() => void check()}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  style={[
                    styles.input,
                    large && { paddingHorizontal: 4, letterSpacing: 0 },
                    invalidCode && styles.invalid,
                  ]}
                />
                {message ? (
                  <View nativeID={errorId}>
                    <ErrorText>{invalidCode ? `! ${message}` : message}</ErrorText>
                  </View>
                ) : null}
                <Button
                  label={error ? t.retry : v.check}
                  onPress={() => void check()}
                  busy={busy}
                  disabled={!code.trim()}
                />
              </KeyboardSafe>
            </>
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  content: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 32, gap: 12 },
  handle: {
    width: 38,
    height: 5,
    borderRadius: 4,
    alignSelf: 'center',
    backgroundColor: colors.line,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, minWidth: 0, fontSize: 21, fontWeight: '800', color: colors.ink },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  cross: {
    textAlign: 'center',
    fontSize: 18,
    backgroundColor: colors.soft,
    color: colors.ink,
    borderRadius: 24,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  small: { color: colors.muted, fontSize: 14, maxWidth: '100%' },
  result: { gap: 16, paddingVertical: 6 },
  amount: {
    fontSize: 44,
    fontWeight: '800',
    color: colors.ink,
    maxWidth: '100%',
    textAlign: 'center',
  },
  bar: { backgroundColor: colors.line, borderRadius: 8, overflow: 'hidden' },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  status: {
    maxWidth: '100%',
    borderWidth: 1,
    borderRadius: 20,
    borderColor: colors.line,
    color: colors.ink,
    fontWeight: '600',
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  active: {
    backgroundColor: colors.successSurface,
    borderColor: colors.successBorder,
    color: colors.success,
  },
  invalid: { borderColor: colors.danger },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.ink,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.ink,
    letterSpacing: 2,
    minHeight: 44,
    minWidth: 44,
  },
}));
