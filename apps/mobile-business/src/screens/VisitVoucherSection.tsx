import { memo, useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type VisitVoucherPayments } from '../api';
import { formatPrice } from '../day';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';
import {
  type VoucherPaymentAttempt,
  hasNewVoucherPayment,
  printedCode,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherAmount,
  voucherLookupCode,
  voucherErrorText,
} from '../vouchers';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';

type UnconfirmedPayment = VoucherPaymentAttempt & { clearDraft: () => void };
const unconfirmedPayments = new WeakMap<SalonChoice, Map<string, UnconfirmedPayment>>();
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

function VoucherPayments(props: Props) {
  const { api, t, salon, appointmentId } = props;
  const v = t.vouchers;
  const [payments, setPayments] = useState<VisitVoucherPayments | null>(null);
  const [open, setOpen] = useState(false);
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
  const [error, setError] = useState<{ field: 'code' | 'amount'; text: string } | null>(null);
  const codeInput = useRef<ComponentRef<typeof TextInput>>(null);
  const amountInput = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (error && !busy) (error.field === 'code' ? codeInput : amountInput).current?.focus();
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
          () => withNetworkTimeout(api.visitVoucherPayments(orgId, locationId, appointmentId)),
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
        attempts?.delete(appointmentId);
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
    const wanted = voucherLookupCode(code);
    if (!wanted) return setError({ field: 'code', text: code.trim() ? v.notFound : v.code });
    const grosze = voucherAmount(amount, 'payment');
    if (grosze === null) return setError({ field: 'amount', text: v.wrongAmount });
    if (props.toPayGrosze !== null && payments) {
      const remaining = Math.max(0, props.toPayGrosze - payments.totalGrosze);
      if (grosze > remaining) {
        return setError({ field: 'amount', text: fill(v.visitLeft, { amount: money(remaining) }) });
      }
    }
    let field: 'code' | 'amount' = 'code';
    submitting.current = true;
    setBusy(true);
    try {
      const found = await api.giftVoucherByCode(salon.orgId, salon.locationId, wanted);
      if (signal.aborted) return;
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
          )
          .then((result) => {
            clearSubmittedDraft();
            return result;
          })
          .catch((cause: unknown) => {
            // A truncated success receipt still represents a possibly committed payment.
            if (
              !(cause instanceof ApiError) ||
              cause.status < 400 ||
              cause.status === 408 ||
              cause.status >= 500
            ) {
              const attempts =
                unconfirmedPayments.get(salon) ?? new Map<string, UnconfirmedPayment>();
              attempts.set(appointmentId, {
                voucherId: found.voucher.id,
                amountGrosze: grosze,
                priorUseIds: new Set((found.uses ?? payments?.payments ?? []).map((use) => use.id)),
                clearDraft: clearSubmittedDraft,
              });
              unconfirmedPayments.set(salon, attempts);
            }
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
      const text = voucherErrorText(e, t);
      if (e instanceof ApiError && e.status === 404) setError({ field: 'code', text: v.notFound });
      else if (e instanceof ApiError && e.code === 'VOUCHER_BALANCE')
        setError({ field: 'amount', text });
      else if (
        e instanceof ApiError &&
        ['VOUCHER_EXPIRED', 'VOUCHER_CANCELLED', 'VALIDATION_ERROR'].includes(e.code ?? '')
      )
        setError({ field: 'code', text });
      else setError(text ? { field, text } : null);
      if (unconfirmedPayments.get(salon)?.has(appointmentId)) await load(signal);
    } finally {
      submitting.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  const confirmation = info ? (
    <Text role="status" style={styles.info}>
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
          <Text style={styles.label}>{v.code}</Text>
          <TextInput
            ref={codeInput}
            accessibilityLabel={v.code}
            accessibilityHint={error?.field === 'code' ? error.text : undefined}
            placeholder="ABCD-EFGH"
            placeholderTextColor={colors.placeholder}
            value={code}
            maxLength={20}
            multiline
            numberOfLines={2}
            blurOnSubmit
            returnKeyType="done"
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            aria-invalid={error?.field === 'code'}
            aria-describedby={error?.field === 'code' ? 'visit-voucher-code-error' : undefined}
            onChangeText={(value) => {
              setDraft((current) => ({ ...current, code: value.replace(/[\r\n]/g, '') }));
              if (error?.field === 'code') setError(null);
            }}
            style={[styles.input, error?.field === 'code' && styles.invalid]}
            testID="visit-voucher-code"
          />
          {error?.field === 'code' ? (
            <View nativeID="visit-voucher-code-error">
              <ErrorText>! {error.text}</ErrorText>
            </View>
          ) : null}
          <Text style={styles.label}>{v.payAmount}</Text>
          <TextInput
            ref={amountInput}
            accessibilityLabel={v.payAmount}
            accessibilityHint={error?.field === 'amount' ? error.text : undefined}
            value={amount}
            keyboardType="decimal-pad"
            editable={!busy}
            aria-invalid={error?.field === 'amount'}
            aria-describedby={error?.field === 'amount' ? 'visit-voucher-amount-error' : undefined}
            onChangeText={(value) => {
              setDraft((current) => ({ ...current, amount: value }));
              if (error?.field === 'amount') setError(null);
            }}
            style={[styles.input, error?.field === 'amount' && styles.invalid]}
            testID="visit-voucher-amount"
          />
          {error?.field === 'amount' ? (
            <View nativeID="visit-voucher-amount-error">
              <ErrorText>! {error.text}</ErrorText>
            </View>
          ) : null}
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
          label={v.visitOpen}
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
              {` · ${p.time}${p.byName ? ` · ${p.byName}` : ''}`}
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

const styles = StyleSheet.create({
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
  amount: { maxWidth: '100%' },
  undone: { textDecorationLine: 'line-through', opacity: 0.6 },
  info: { color: colors.ink, fontSize: 14 },
  invalid: { borderColor: colors.danger },
  input: {
    minHeight: 44,
    minWidth: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
});
