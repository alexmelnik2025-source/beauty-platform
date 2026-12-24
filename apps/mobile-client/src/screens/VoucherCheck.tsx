import { useLargeText } from './useLargeText';
import { SalonAction } from './SalonAction';
import { type ComponentRef, memo, useEffect, useId, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, ClientApi, type Locale, type PublicGiftVoucher } from '../api';
import { API_URL } from '../config';
import { tokenStore } from '../storage';
import { errorText } from '../errors';
import { formatPrice, LOCALE_TAGS } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

/** "17 lutego 2027": a voucher may be valid into the next year, so the year is shown. */
function dayWithYear(date: string, tag: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(tag, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Spaces and dashes are separators in a printed voucher code. */
export function voucherLookupCode(input: string): string | null {
  const code = input.replace(/\s/g, '');
  const compact = code.replace(/-/g, '');
  if (!/^[A-Za-z0-9]{4,20}$/.test(compact)) return null;
  // The API also accepts printed dashes, up to 20 characters in the URL segment.
  return (code.length <= 20 ? code : compact).toUpperCase();
}

function voucherStatus(status: PublicGiftVoucher['status'], t: Dictionary): string {
  return {
    active: t.voucherCheck.statusActive,
    used: t.voucherCheck.statusUsed,
    expired: t.voucherCheck.statusExpired,
    cancelled: t.voucherCheck.statusCancelled,
  }[status];
}

export function VoucherResult({
  voucher,
  t,
  locale,
  statusId,
}: {
  voucher: PublicGiftVoucher;
  t: Dictionary;
  locale: Locale;
  statusId?: string;
}) {
  const money = (value: number) => formatPrice(value, voucher.currency ?? 'PLN', locale);
  return (
    <View role="status" aria-live="polite" style={styles.result}>
      <Text
        nativeID={statusId}
        style={[styles.body, voucher.status === 'expired' && { color: colors.danger }]}
      >
        {voucherStatus(voucher.status, t)}
        {' · '}
        {voucher.validUntil
          ? fill(t.voucherCheck.validUntil, {
              date: dayWithYear(voucher.validUntil, LOCALE_TAGS[locale]),
            })
          : t.voucherCheck.noEnd}
      </Text>
      <Text style={styles.strong}>
        {fill(t.voucherCheck.left, {
          left: money(voucher.balanceGrosze),
          amount: money(voucher.amountGrosze),
        })}
      </Text>
      {voucher.status === 'active' ? (
        <Text style={styles.small}>{t.voucherCheck.payAtSalon}</Text>
      ) : null}
    </View>
  );
}

/**
 * Task 538: "Sprawdź bon" on the salon screen — a client with a gift voucher of this salon types
 * its code and sees what is left and until when (the same as on the salon page, task 537). Only
 * the value and the dates: who it is for and the payments stay in the salon.
 */
type VoucherProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  onSalonFocusChange?: (focused: boolean) => void;
};

export const VoucherCheck = memo(function VoucherCheck(props: VoucherProps) {
  return <VoucherForm key={props.slug} {...props} />;
});

function VoucherForm({ api, t, locale, slug, onSalonFocusChange }: VoucherProps) {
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
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const labelId = useId();
  const errorId = useId();
  const statusId = useId();
  const large = useLargeText();
  const [open, setOpen] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalidCode, setInvalidCode] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? errorText(failure.cause, t) : '';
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
      if (current === pending.current) setVoucher(result);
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

  if (!open) {
    if (onSalonFocusChange)
      return (
        <SalonAction
          icon="gift"
          title={t.salon.voucherTitle}
          hint={t.salon.voucherHint}
          onPress={() => setOpen(true)}
        />
      );
    return <Button kind="secondary" label={t.voucherCheck.open} onPress={() => setOpen(true)} />;
  }

  const message = invalidCode ? t.voucherCheck.notFound : error;
  const inactiveStatus =
    voucher && voucher.status !== 'active' ? voucherStatus(voucher.status, t) : '';

  return (
    <Card>
      <View style={styles.labelRow}>
        <Text nativeID={labelId} style={[styles.body, styles.label]}>
          {t.voucherCheck.code}
        </Text>
        <Button
          kind="link"
          label="?"
          a11yLabel={t.voucherCheck.title}
          expanded={showHint}
          onPress={() => setShowHint((shown) => !shown)}
        />
      </View>
      {showHint ? <Text style={styles.small}>{t.voucherCheck.hint}</Text> : null}
      <TextInput
        ref={field}
        autoFocus={!onSalonFocusChange}
        onFocus={() => onSalonFocusChange?.(true)}
        onBlur={() => onSalonFocusChange?.(false)}
        aria-labelledby={labelId}
        aria-invalid={invalidCode}
        aria-describedby={message ? errorId : inactiveStatus ? statusId : undefined}
        accessibilityLabel={t.voucherCheck.code}
        accessibilityHint={message || inactiveStatus || undefined}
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
          (invalidCode || voucher?.status === 'expired') && styles.invalid,
        ]}
      />
      {message ? (
        <View nativeID={errorId}>
          <ErrorText>{invalidCode ? `! ${message}` : message}</ErrorText>
        </View>
      ) : null}
      {error ? <Button label={t.retry} onPress={() => void check()} /> : null}
      {voucher ? (
        <VoucherResult voucher={voucher} t={t} locale={locale} statusId={statusId} />
      ) : null}
      {error ? null : (
        <Button
          label={t.voucherCheck.check}
          onPress={() => void check()}
          busy={busy}
          disabled={!code.trim()}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { flexShrink: 1 },
  small: { color: colors.muted, fontSize: 14, marginVertical: 6 },
  body: { color: colors.ink, fontSize: 15 },
  strong: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  result: { gap: 4, marginTop: 10 },
  invalid: { borderColor: colors.danger },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.ink,
    letterSpacing: 2,
    minHeight: 44,
    minWidth: 44,
  },
});
