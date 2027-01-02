import { clockText } from '../american';
import { memo, useCallback, useEffect, useRef, useState, type ComponentRef, type Ref } from 'react';
import { Platform, Text, TextInput, View, type TextInputProps } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type VisitVoucherPayments } from '../api';
import { screenRead } from '../network';
import { formatPrice } from '../day';
import { useFormDraft } from '../formDrafts';
import { pendingRequest, type PendingRequest } from '../guard';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';
import {
  type VoucherPaymentAttempt,
  hasNewVoucherPayment,
  isVoucherPaymentListed,
  printedCode,
  uncertainVoucherWrite,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherAmount,
  voucherLookupCode,
  voucherErrorText,
} from '../vouchers';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';
import { themedStyles } from '../theme';

/** Kept with its key until the visit's list shows the payment: a retry never takes money twice. */
type UnconfirmedPayment = VoucherPaymentAttempt & PendingRequest & { clearDraft: () => void };
const unconfirmedPayments = new WeakMap<SalonChoice, Map<string, UnconfirmedPayment>>();

function validAmount(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function checkedPayments(data: VisitVoucherPayments) {
  if (
    !validAmount(data?.totalGrosze) ||
    !Array.isArray(data.payments) ||
    !data.payments.every(
      (item) =>
        typeof item?.id === 'string' &&
        item.id.trim() &&
        typeof item.code === 'string' &&
        item.code.trim() &&
        validAmount(item.amountGrosze) &&
        (item.byName == null || typeof item.byName === 'string'),
    )
  ) {
    throw new Error('Incomplete voucher payments');
  }
  return data;
}

const voucherCache = new SalonReadCache<VisitVoucherPayments>();
export function invalidateVisitVoucherPayments(salon: SalonChoice) {
  voucherCache.clear(salon);
}

const pendingVoucherWrites = new PendingVisitWrites();
const emptyDraft: { code: string; amount?: string } = { code: '' };

interface Props {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  appointmentId: string;
  /** The visit price after discounts; null when the price is hidden. */
  toPayGrosze: number | null;
  serviceName: string;
  /** The button that opens the form (default: "does the client pay with a voucher?"). */
  openLabel?: string;
  /** What vouchers have already paid for this visit. */
  onTotal?: (grosze: number) => void;
  /** Whether the form is open. */
  onOpen?: (open: boolean) => void;
}

/**
 * Task 542: "Zapłać bonem" in the card of a visit that took place — the same as in the cabinet
 * (task 541): the code from the voucher and the amount (what is left to pay for the visit is
 * filled in); the payment belongs to the visit and is listed here. Everyone who sees the visit.
 */
export function VisitVoucherSection(props: Props) {
  const key = JSON.stringify([props.salon.orgId, props.salon.locationId, props.appointmentId]);
  return <VoucherPayments key={key} {...props} />;
}

type VoucherError = { field: 'code' | 'amount'; text: string };

export function validateVoucherPayment(
  code: string,
  amount: string,
  v: Dictionary['vouchers'],
): VoucherError | { wanted: string; grosze: number } {
  const wanted = voucherLookupCode(code);
  if (!wanted) return { field: 'code', text: code.trim() ? v.notFound : v.code };
  const grosze = voucherAmount(amount, 'payment');
  if (grosze === null) return { field: 'amount', text: v.wrongAmount };
  return { wanted, grosze };
}

function VoucherPayments(props: Props) {
  const { api, t, salon, appointmentId } = props;
  const v = t.vouchers;
  const [payments, setPayments] = useState<VisitVoucherPayments | null>(null);
  const { onTotal } = props;
  useEffect(() => {
    if (payments) onTotal?.(payments.totalGrosze);
  }, [payments, onTotal]);
  const [open, setOpen] = useState(false);
  const { onOpen } = props;
  useEffect(() => onOpen?.(open), [open, onOpen]);
  const [draft, setDraft, clearSubmittedDraft] = useFormDraft(
    `visitVoucher.${appointmentId}.payment`,
    emptyDraft,
  );
  const remainingAmount = visitVoucherAmount(props.toPayGrosze, payments?.totalGrosze ?? 0);
  const amount =
    draft.amount ?? (props.locale === 'en' ? remainingAmount.replace(',', '.') : remainingAmount);
  const { code } = draft;
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VoucherError | { field: 'action'; text: string } | null>(null);
  const codeInput = useRef<ComponentRef<typeof TextInput>>(null);
  const amountInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (error && error.field !== 'action' && !busy)
      (error.field === 'code' ? codeInput : amountInput).current?.focus();
  }, [error, busy]);
  const [info, setInfo] = useState('');
  const money = (hundredths: number) => formatPrice(hundredths, salon.currency, props.locale);

  const { orgId, locationId } = salon;
  const scope = useRef<AbortController | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown; attempt: number } | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        await pendingVoucherWrites.waitFor(salon, appointmentId);
        if (signal.aborted) return;
        const data = await voucherCache.read(
          salon,
          () =>
            withNetworkTimeout(api.visitVoucherPayments(orgId, locationId, appointmentId)).then(
              checkedPayments,
            ),
          appointmentId,
        );
        if (signal.aborted) return;
        const attempts = unconfirmedPayments.get(salon);
        const attempt = attempts?.get(appointmentId);
        if (attempt && hasNewVoucherPayment(data, attempt)) {
          attempt.clearDraft();
          setOpen(false);
          setError(null);
        }
        if (attempt && isVoucherPaymentListed(data, attempt)) attempts?.delete(appointmentId);
        setPayments(data);
        setLoadFailure(null);
      } catch (cause) {
        if (!signal.aborted) setLoadFailure({ cause, attempt: readAttempt });
      }
    },
    [api, salon, orgId, locationId, appointmentId, readAttempt],
  );

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const pay = async () => {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || submitting.current) return;
    setLoadFailure(null);
    setError(null);
    setInfo('');
    const result = validateVoucherPayment(code, amount, v);
    if ('field' in result) return setError(result);
    const { wanted, grosze } = result;
    if (props.toPayGrosze !== null && payments) {
      const remaining = Math.max(0, props.toPayGrosze - payments.totalGrosze);
      if (grosze > remaining) {
        return setError({ field: 'amount', text: fill(v.visitLeft, { amount: money(remaining) }) });
      }
    }
    let field: 'code' | 'amount' = 'code';
    let uncertain = false;
    submitting.current = true;
    setBusy(true);
    try {
      // A lookup retry must never resume a payment after the user edits its amount.
      const lookup = screenRead(() => codeInput.current?.focus());
      const abort = () => lookup.abort();
      signal.addEventListener('abort', abort);
      const found = await withNetworkTimeout(
        api.giftVoucherByCode(salon.orgId, salon.locationId, wanted, lookup.signal),
        lookup.signal,
      ).finally(() => {
        signal.removeEventListener('abort', abort);
        lookup.abort();
      });
      if (signal.aborted) return;
      if (
        typeof found?.voucher?.id !== 'string' ||
        !found.voucher.id.trim() ||
        (found.uses != null &&
          (!Array.isArray(found.uses) ||
            !found.uses.every((use) => typeof use?.id === 'string' && use.id.trim())))
      ) {
        throw new Error('Incomplete voucher lookup');
      }
      const attempts = unconfirmedPayments.get(salon) ?? new Map<string, UnconfirmedPayment>();
      unconfirmedPayments.set(salon, attempts);
      const previous = attempts.get(appointmentId);
      if (
        previous?.voucherId === found.voucher.id &&
        previous.amountGrosze === grosze &&
        (found.uses ?? []).some(
          (use) =>
            use.appointmentId === appointmentId &&
            use.amountGrosze === grosze &&
            !previous.priorUseIds.has(use.id),
        )
      ) {
        // The unanswered payment went through: show it instead of paying again.
        voucherCache.clear(salon);
        await load(signal);
        return;
      }
      if (found.voucher.status === 'used') {
        setError({ field: 'code', text: v.statusUsed });
        return;
      }
      if (found.voucher.status === 'expired' || found.voucher.status === 'cancelled') {
        setError({
          field: 'code',
          text: found.voucher.status === 'expired' ? v.errorExpired : v.errorCancelled,
        });
        return;
      }
      if (found.voucher.status !== 'active' || !validAmount(found.voucher.balanceGrosze)) {
        throw new Error('Incomplete voucher lookup');
      }
      field = 'amount';
      if (grosze > found.voucher.balanceGrosze) {
        setError({
          field,
          text: `${v.errorBalance} ${fill(v.left, {
            left: money(found.voucher.balanceGrosze),
            amount: money(found.voucher.amountGrosze),
          })}`,
        });
        return;
      }
      const sent = pendingRequest(previous, 'visit-voucher', [found.voucher.id, grosze]);
      const next = await pendingVoucherWrites.track(
        salon,
        appointmentId,
        api
          .redeemGiftVoucher(
            salon.orgId,
            salon.locationId,
            found.voucher.id,
            grosze,
            props.serviceName,
            appointmentId,
            sent.key,
          )
          .then((result) => {
            if (!validAmount(result?.voucher?.balanceGrosze)) {
              throw new Error('Incomplete voucher receipt');
            }
            attempts.delete(appointmentId);
            clearSubmittedDraft();
            return result;
          })
          .catch((cause: unknown) => {
            // A truncated success receipt still represents a possibly committed payment.
            uncertain = uncertainVoucherWrite(cause);
            if (uncertain) {
              attempts.set(appointmentId, {
                ...sent,
                voucherId: found.voucher.id,
                amountGrosze: grosze,
                priorUseIds:
                  previous?.key === sent.key
                    ? previous.priorUseIds
                    : new Set((found.uses ?? payments?.payments ?? []).map((use) => use.id)),
                clearDraft: clearSubmittedDraft,
              });
            } else attempts.delete(appointmentId);
            throw cause;
          })
          .finally(() => voucherCache.clear(salon)),
      );
      if (signal.aborted) return;
      setInfo(fill(v.paid, { amount: money(grosze), left: money(next.voucher.balanceGrosze) }));
      setOpen(false);
      await load(signal);
    } catch (e) {
      if (signal.aborted) return;
      const text = voucherErrorText(e, t) || (field === 'code' ? t.error.network : '');
      if (e instanceof ApiError && e.status === 404) setError({ field: 'code', text: v.notFound });
      else if (e instanceof ApiError && e.code === 'VOUCHER_BALANCE')
        setError({ field: 'amount', text });
      else if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        if (field === 'amount' && e.details.some(({ path }) => path === 'amountGrosze')) {
          setError({ field, text: v.wrongAmount });
        } else if (
          field === 'code' &&
          (!e.details.length || e.details.some(({ path }) => path === 'code' || path === ''))
        ) {
          // The lookup validates the code URL parameter directly, so its path can be empty.
          setError({ field, text: v.notFound });
        } else {
          setError({ field: 'action', text: t.error.generic });
        }
      } else if (
        e instanceof ApiError &&
        ['VOUCHER_EXPIRED', 'VOUCHER_CANCELLED'].includes(e.code ?? '')
      )
        setError({ field: 'code', text });
      else setError(text ? { field, text } : null);
      if (uncertain) await load(signal);
    } finally {
      submitting.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  const confirmation = info ? (
    <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
      {info}
    </Text>
  ) : null;
  if (loadFailure) {
    return (
      <View style={{ gap: 6 }} testID="visit-vouchers">
        {confirmation}
        <VisitReadError
          title={v.title}
          message={voucherErrorText(loadFailure.cause, t)}
          refresh={t.day.refresh}
          retrying={busy || loadFailure.attempt !== readAttempt}
          onRetry={() => setReadAttempt(readAttempt + 1)}
        />
      </View>
    );
  }
  if (!payments) return null;
  const left = visitVoucherLeft(props.toPayGrosze, payments.totalGrosze);

  return (
    <View style={{ gap: 6 }} testID="visit-vouchers">
      <PaymentHistory
        payments={payments}
        left={left}
        v={v}
        currency={salon.currency}
        locale={props.locale}
      />
      {confirmation}
      {open ? (
        <View style={{ gap: 8 }}>
          {!payments.payments.length ? <Text style={styles.muted}>{v.noUses}</Text> : null}

          <VoucherField
            ref={codeInput}
            label={v.code}
            error={error?.field === 'code' ? error.text : undefined}
            placeholder="ABCD-EFGH"
            placeholderTextColor={colors.placeholder}
            value={code}
            maxLength={20}
            blurOnSubmit
            returnKeyType="done"
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            onChangeText={(value) => {
              setDraft((current) => ({ ...current, code: value.replace(/[\r\n]/g, '') }));
              if (error?.field === 'code') setError(null);
            }}
            field="code"
          />

          <VoucherField
            ref={amountInput}
            label={v.payAmount}
            error={error?.field === 'amount' ? error.text : undefined}
            value={amount}
            keyboardType="decimal-pad"
            editable={!busy}
            onChangeText={(value) => {
              setDraft((current) => ({ ...current, amount: value }));
              if (error?.field === 'amount') setError(null);
            }}
            field="amount"
          />
          {error?.field === 'action' ? <ErrorText>{error.text}</ErrorText> : null}
          <View style={styles.row}>
            <Button label={v.pay} busy={busy} onPress={pay} />
            <Button
              kind="link"
              label={t.clients.cancel}
              disabled={busy}
              onPress={() => {
                setDraft(emptyDraft);
                setOpen(false);
                setError(null);
              }}
            />
          </View>
        </View>
      ) : (
        <Button
          kind="link"
          label={props.openLabel ?? v.visitOpen}
          expanded={false}
          disabled={busy}
          onPress={() => {
            setOpen(true);
            setInfo('');
          }}
        />
      )}
    </View>
  );
}

export function VoucherField({
  label,
  error,
  field,
  ...input
}: TextInputProps & {
  ref: Ref<ComponentRef<typeof TextInput>>;
  label: string;
  error?: string;
  field: VoucherError['field'];
}) {
  const testID = 'visit-voucher-' + field;
  const code = field === 'code';
  const errorId = error ? testID + '-error' : undefined;
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...input}
        testID={testID}
        multiline={code}
        scrollEnabled={!code}
        numberOfLines={code && Platform.OS === 'web' ? 2 : undefined}
        accessibilityLabel={label}
        accessibilityHint={error}
        accessibilityState={{ disabled: input.editable === false }}
        aria-invalid={!!error}
        aria-describedby={errorId}
        style={[styles.input, code && styles.code, !!error && styles.invalid]}
      />
      {error ? (
        <View nativeID={errorId}>
          <ErrorText>! {error}</ErrorText>
        </View>
      ) : null}
    </>
  );
}

const PaymentHistory = memo(function PaymentHistory({
  payments,
  left,
  v,
  currency,
  locale,
}: {
  payments: VisitVoucherPayments;
  left: number | null;
  v: Dictionary['vouchers'];
  currency: string;
  locale: Locale;
}) {
  if (!payments.payments.length) return null;
  const money = (hundredths: number) => formatPrice(hundredths, currency, locale);
  return (
    <>
      <Text style={styles.label}>{fill(v.visitPaid, { amount: money(payments.totalGrosze) })}</Text>
      {left === null ? null : (
        <Text style={styles.label} testID="visit-voucher-left">
          {left > 0 ? fill(v.visitLeft, { amount: money(left) }) : v.visitCovered}
        </Text>
      )}
      {payments.payments.map((p) => (
        <View key={p.id} style={styles.row}>
          <Text style={[styles.name, p.undoneDate ? styles.undone : null]}>
            {printedCode(p.code)}
            <Text style={styles.muted}>
              {p.time ? ` · ${clockText(p.time)}` : ''}
              {p.byName ? ` · ${p.byName}` : ''}
              {p.undoneDate ? ` · ${fill(v.undoneMark, { date: p.undoneDate })}` : ''}
            </Text>
          </Text>
          <Text style={[styles.muted, styles.amount, p.undoneDate ? styles.undone : null]}>
            {money(p.amountGrosze)}
          </Text>
        </View>
      ))}
    </>
  );
});

const styles = themedStyles(() => ({
  label: { marginTop: 8, fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  name: { fontSize: 16, color: colors.ink, maxWidth: '100%', flexShrink: 1, flexGrow: 1 },
  muted: { color: colors.muted, fontSize: 14 },
  amount: { flexShrink: 1, maxWidth: '100%' },
  undone: { textDecorationLine: 'line-through', opacity: 0.6 },
  info: { color: colors.ink, fontSize: 14 },
  invalid: { borderColor: colors.danger },
  code: {
    textAlignVertical: 'top',
    ...Platform.select({ web: { fieldSizing: 'content' } }),
  },
  input: {
    width: '100%',
    minHeight: 44,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
}));
