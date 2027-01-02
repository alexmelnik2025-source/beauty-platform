import { clockText } from '../american';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { PendingVisitWrites } from './VisitCouponsSection';
import { OfflineError, screenRead } from '../network';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Text,
  View,
  type ScrollViewInstance,
  type TextStyle,
} from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type GiftVoucher,
  type GiftVoucherDetails,
  type GiftVoucherList,
  type GiftVoucherOrder,
  type Locale,
} from '../api';
import { dayTitle, formatPrice, todayIn } from '../day';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import {
  endsSoon,
  type CounterPayment,
  hasCounterPayment,
  uncertainVoucherWrite,
  markCancelled,
  newestSale,
  paymentListed,
  saleListed,
  type VoucherAttempt,
  parseValidUntil,
  voucherAmount,
  voucherLookupCode,
  voucherErrorText,
  voucherLine,
  voucherCheckLink,
  voucherStatus,
  voucherText,
} from '../vouchers';
import { WEB_URL } from '../config';
import { bookingLink, shareCsv, shareText } from '../share';
import { csvTools, orderShareTools } from './csvTools';
import type { PaymentMethod } from '../payment';
import { usCardWords } from '../usGiftCards';
import { OrderSheet } from './OrderSheet';
import { movementKey } from '../tillClose';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import { invalidateVisitVoucherPayments } from './VisitVoucherSection';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { SalonReadCache } from './HistoryScreen';
import { findOrders, orderDone, orderWords } from '../voucherOrders';
import { VoucherPayment, VoucherSelling, WaitingOrders } from './VoucherOrdersSection';
import { themedStyles } from '../theme';

export const voucherLists = new SalonReadCache<GiftVoucherList>();

function readableVoucher(row: GiftVoucher) {
  return (
    !!row?.id &&
    !!row.code &&
    !!row.status &&
    !!row.soldDate &&
    Number.isSafeInteger(row.amountGrosze) &&
    Number.isSafeInteger(row.balanceGrosze)
  );
}

export function replaceVoucher(list: GiftVoucherList, next: GiftVoucher): GiftVoucherList {
  const old = list.vouchers.find((row) => row.id === next.id);
  if (!old) return list;
  // Remove the previous contribution before adding the new balance and expiry.
  const removed = old.status === 'active' ? markCancelled(list, next)! : list;
  const base =
    removed === list
      ? { ...list, vouchers: list.vouchers.map((row) => (row.id === next.id ? next : row)) }
      : removed;
  if (next.status !== 'active') return base;
  const soon = base.expiringSoon;
  return {
    ...base,
    activeBalanceGrosze: base.activeBalanceGrosze + next.balanceGrosze,
    expiringSoon: endsSoon(next, soon.until)
      ? { ...soon, count: soon.count + 1, balanceGrosze: soon.balanceGrosze + next.balanceGrosze }
      : soon,
  };
}

// Returning to the screen must not read the ledger before the previous write settles.
const writes = new PendingVisitWrites();

// Keep the key alongside the form across navigation, restarts and stale ledger reads — for a retry
// of the same operation only. `body` is what the form would send now, null while it is not valid.
function useVoucherRetry(
  field: string,
  body: { amountGrosze: number } | null,
  empty: boolean,
  busy: boolean,
) {
  const [attempt, setAttempt, clearAttempt] = useFormDraft<VoucherAttempt | null>(field, null);
  const request = body && JSON.stringify(body);
  // A cleared or edited form describes another operation, even if it is typed back later.
  const abandoned = !!attempt && !busy && (request ? request !== attempt.request : empty);
  useEffect(() => {
    if (abandoned) clearAttempt();
  }, [abandoned, clearAttempt]);
  function begin(
    sent: { amountGrosze: number },
    prior: Pick<VoucherAttempt, 'priorIds' | 'priorSale'>,
  ) {
    const next = JSON.stringify(sent);
    if (attempt?.request === next) return attempt.key;
    const key = `voucher-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    setAttempt({ request: next, key, amountGrosze: sent.amountGrosze, ...prior });
    return key;
  }
  function finish(key: string) {
    setAttempt((current) => (current?.key === key ? null : current));
  }
  return { attempt, begin, finish, clearAttempt };
}

function VoucherHint({ label, text }: { label: string; text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <Button
        kind="link"
        compact
        label="ⓘ"
        a11yLabel={label}
        expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
      />
      {expanded ? <Text style={styles.muted}>{text}</Text> : null}
    </>
  );
}

function Input(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  numeric?: boolean;
  editable?: boolean;
  error?: string;
  caps?: boolean;
}) {
  const [wrapCode, setWrapCode] = useState(false);
  return (
    <View style={styles.field}>
      <Text
        style={styles.label}
        onLayout={
          props.caps ? ({ nativeEvent }) => setWrapCode(nativeEvent.layout.height > 23) : undefined
        }
      >
        {props.label}
      </Text>
      <FormField
        editable={props.editable}
        error={props.error}
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChange}
        keyboardType={props.numeric ? 'decimal-pad' : 'default'}
        multiline={wrapCode}
        numberOfLines={wrapCode ? 3 : undefined}
        submitBehavior={wrapCode ? 'blurAndSubmit' : undefined}
        autoCapitalize={props.caps ? 'characters' : 'sentences'}
        autoCorrect={false}
        style={styles.input}
      />
    </View>
  );
}

const VoucherSummary = memo(function VoucherSummary({
  voucher: x,
  t,
  locale,
  currency,
  until,
}: {
  voucher: GiftVoucher;
  t: Dictionary;
  locale: Locale;
  currency: string;
  until: string;
}) {
  const v = t.vouchers;
  return (
    <>
      <Text style={styles.code}>
        {x.code} · {voucherStatus(x, t)}
      </Text>
      <Text style={styles.text}>{voucherLine(x, t, currency, locale)}</Text>
      {endsSoon(x, until) ? <Text style={styles.warn}>{v.expiringMark}</Text> : null}
      <Text style={styles.muted}>
        {fill(v.soldOn, { date: dayTitle(x.soldDate, locale) })}
        {x.recipient ? ` · ${fill(v.forWhom, { name: x.recipient })}` : ''}
        {x.paymentMethod
          ? ` · ${fill(v.paidWith, { method: t.visit.paymentMethods[x.paymentMethod] })}`
          : ''}
      </Text>
    </>
  );
});

/** One voucher: code, status, what is left; "Zapłać bonem" while it may be used; its payments. */
function VoucherCard(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  details: GiftVoucherDetails;
  refreshing: boolean;
  onRefresh: () => void;
  onChange: (next: GiftVoucherDetails) => void;
}) {
  const { api, t, locale, salon, details } = props;
  const manager = salon.role !== 'staff';
  const v = t.vouchers;
  const us = usCardWords[locale];
  const { voucher, uses } = details;
  const money = (n: number) => formatPrice(n, salon.currency, locale);
  const [amount, setAmount, clearAmount] = useFormDraft(`voucher.${voucher.id}.amount`, '');
  const [note, setNote, clearNote] = useFormDraft(`voucher.${voucher.id}.note`, '');
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function trackWrite(operation: Promise<void>) {
    voucherLists.clear(salon);
    writes.track(salon, 'list', operation);
    writes.track(salon, 'id:' + voucher.id, operation);
    writes.track(salon, 'code:' + voucher.code, operation);
  }
  const [pending, setPending, clearPending] = useFormDraft<CounterPayment | null>(
    `voucher.${voucher.id}.pending`,
    null,
  );
  const paymentGrosze = voucherAmount(amount, 'payment');
  const payment =
    paymentGrosze === null
      ? null
      : { amountGrosze: paymentGrosze, note: note.trim().slice(0, 120) };
  const {
    attempt: paymentAttempt,
    begin: beginPayment,
    finish: finishPayment,
    clearAttempt: clearPayment,
  } = useVoucherRetry(
    `voucher.${voucher.id}.retry`,
    payment,
    !amount.trim(),
    saving || props.refreshing || !!pending,
  );
  const beforePayment = useRef<GiftVoucherDetails | null>(null);
  const busy = saving || props.refreshing || !!pending;
  const [undoError, setUndoError] = useState('');
  const [editError, setEditError] = useState('');
  const [error, setError] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [info, setInfo] = useState('');
  const [editDraft, setEditDraft, clearEdit] = useFormDraft<{
    until?: string;
    recipient?: string;
    note?: string;
    payment?: PaymentMethod | null;
  } | null>(`voucher.${voucher.id}.edit`, null);
  const editUntil = editDraft?.until ?? voucher.validUntil ?? '';
  const editRecipient = editDraft?.recipient ?? voucher.recipient ?? '';
  const editNote = editDraft?.note ?? voucher.note ?? '';
  const editPayment = editDraft?.payment === undefined ? voucher.paymentMethod : editDraft.payment;
  const cash = manager ? voucher.cashOutGrosze : undefined;
  const [cashing, setCashing] = useState<number | null>(null);
  const [cashError, setCashError] = useState('');
  // A lost answer is asked for again with the same key, so the money is given once.
  const cashKey = useRef('');
  // Task 532: the payment the owner or a manager is asked about before undoing it.
  const [undoing, setUndoing] = useState<string | null>(null);
  // Task 539: while the salon page is public, "Wyślij bon" adds the link that shows what is left.
  const [checkUrl, setCheckUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api
      .location(salon.orgId, salon.locationId)
      .then((location) => {
        if (!live) return;
        setCheckUrl(
          location.onlineBookingEnabled
            ? voucherCheckLink(bookingLink(WEB_URL, location), voucher.code)
            : undefined,
        );
      })
      .catch(() => live && setCheckUrl(undefined));
    return () => {
      live = false;
    };
  }, [api, salon.orgId, salon.locationId, voucher.code]);

  useEffect(() => {
    // The first read after a lost answer can be too early: keep looking in every later one.
    const lost = pending ?? paymentAttempt;
    if (!lost || (pending ? beforePayment.current?.uses === details.uses : busy)) return;
    if (paymentAttempt && paymentListed(details.uses, paymentAttempt)) clearPayment();
    if (hasCounterPayment(details.uses, { priorIds: [], ...lost })) {
      clearAmount();
      clearNote();
      setPaymentError('');
      setInfo(
        fill(v.paid, {
          amount: formatPrice(lost.amountGrosze, salon.currency, locale),
          left: formatPrice(details.voucher.balanceGrosze, salon.currency, locale),
        }),
      );
    } else if (pending) {
      setPaymentError(v.checkPayment);
    }
    if (pending) clearPending();
  }, [
    pending,
    paymentAttempt,
    busy,
    details,
    clearPayment,
    clearAmount,
    clearNote,
    clearPending,
    v,
    salon.currency,
    locale,
  ]);

  /** USA: "Выдать остаток деньгами" — the whole rest; the card is then used up. */
  async function cashOut(amountGrosze: number) {
    if (writing.current || busy) return;
    setCashError('');
    setInfo('');
    writing.current = true;
    setSaving(true);
    try {
      const next = await api.cashOutGiftVoucher(
        salon.orgId,
        salon.locationId,
        voucher.id,
        amountGrosze,
        cashKey.current,
      );
      props.onChange(next);
      setCashing(null);
      clearAmount();
      clearNote();
      setInfo(fill(us.done, { amount: money(amountGrosze) }));
    } catch (e) {
      // The sheet covers the line about the lost connection, so it says it itself.
      if (uncertainVoucherWrite(e)) return setCashError(voucherErrorText(e, t) || t.error.network);
      setCashing(null);
      setError(voucherErrorText(e, t));
      if (mounted.current) props.onRefresh();
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  function closeCash() {
    setCashing(null);
    // Nobody knows yet whether the money was written down.
    if (cashError) props.onRefresh();
  }

  async function undo(useId: string, amountGrosze: number, wasCash?: boolean) {
    if (writing.current || busy) return;
    setUndoError('');
    setInfo('');
    writing.current = true;
    setSaving(true);
    try {
      const next = await api.undoGiftVoucherUse(salon.orgId, salon.locationId, voucher.id, useId);
      props.onChange(next);
      setUndoing(null);
      setInfo(
        fill(wasCash ? us.undone : v.undone, {
          amount: money(amountGrosze),
          left: money(next.voucher.balanceGrosze),
        }),
      );
    } catch (e) {
      setUndoError(voucherErrorText(e, t));
    } finally {
      invalidateVisitVoucherPayments(salon);
      writing.current = false;
      setSaving(false);
    }
  }

  function startEdit() {
    setEditError('');
    setInfo('');
    setEditDraft({});
  }

  /** Task 500: "Zmień bon" — owners and managers; the amount stays (the server checks). */
  async function saveEdit() {
    if (writing.current || busy) return;
    setEditError('');
    setInfo('');
    const until = parseValidUntil(editUntil);
    if (until === undefined) return setEditError(v.wrongDate);
    writing.current = true;
    setSaving(true);
    try {
      const updated = await api.updateGiftVoucher(salon.orgId, salon.locationId, voucher.id, {
        ...(voucher.neverExpires ? {} : { validUntil: until }),
        recipient: editRecipient.trim() || null,
        note: editNote.trim() || null,
        paymentMethod: editPayment,
      });
      clearEdit();
      props.onChange({ ...details, voucher: updated });
      setInfo(fill(v.edited, { code: updated.code }));
    } catch (e) {
      setEditError(voucherErrorText(e, t));
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  async function pay() {
    if (writing.current || busy) return;
    setPaymentError('');
    setInfo('');
    if (!payment) return setPaymentError(v.wrongAmount);
    const grosze = payment.amountGrosze;
    writing.current = true;
    setSaving(true);
    const key = beginPayment(payment, { priorIds: uses.map((use) => use.id) });
    try {
      const next = await api.redeemGiftVoucher(
        salon.orgId,
        salon.locationId,
        voucher.id,
        grosze,
        note,
        undefined,
        key,
      );
      finishPayment(key);
      props.onChange(next);
      clearAmount();
      clearNote();
      setInfo(fill(v.paid, { amount: money(grosze), left: money(next.voucher.balanceGrosze) }));
    } catch (e) {
      if (uncertainVoucherWrite(e)) {
        beforePayment.current = details;
        setPending({ amountGrosze: grosze, priorIds: uses.map((use) => use.id) });
        if (mounted.current) props.onRefresh();
        return;
      }
      setPaymentError(voucherErrorText(e, t));
      if (
        e instanceof ApiError &&
        (e.code === 'VOUCHER_BALANCE' ||
          e.code === 'VOUCHER_EXPIRED' ||
          e.code === 'VOUCHER_CANCELLED')
      ) {
        if (mounted.current) props.onRefresh();
      }
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  const dateError = editError === v.wrongDate || editError === v.errorDatePast;
  return (
    <Card>
      <Text style={styles.code}>
        {voucher.code} · {voucherStatus(voucher, t)}
      </Text>
      <Text style={styles.text}>{voucherLine(voucher, t, salon.currency, locale)}</Text>
      {voucher.recipient ? (
        <Text style={styles.text}>{fill(v.forWhom, { name: voucher.recipient })}</Text>
      ) : null}
      {voucher.note ? <Text style={styles.muted}>{voucher.note}</Text> : null}
      {error && !dateError ? <ErrorText>{error}</ErrorText> : null}
      {info ? (
        <Text role="status" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {voucher.status === 'active' ? (
        <>
          <Input
            error={paymentError}
            editable={!busy}
            label={v.payAmount}
            value={amount}
            onChange={(value) => {
              setAmount(value);
              setPaymentError('');
            }}
            numeric
          />
          <Input editable={!busy} label={v.payNote} value={note} onChange={setNote} />
          <Button label={v.pay} busy={busy} onPress={() => trackWrite(pay())} />
          {cash ? (
            <Button
              kind="secondary"
              label={us.payOut}
              disabled={busy}
              onPress={() => {
                setError('');
                setCashError('');
                setInfo('');
                cashKey.current = movementKey();
                setCashing(cash);
              }}
            />
          ) : null}
          <Button
            kind="secondary"
            label={v.share}
            onPress={() => {
              setError('');
              setInfo('');
              const message = voucherText(
                voucher,
                salon.locationName,
                t,
                salon.currency,
                locale,
                checkUrl,
              );
              void shareText(
                { title: fill(v.shareTitle, { salon: salon.locationName }), message },
                orderShareTools(),
              ).then((result) => {
                if (result === 'copied') setInfo(v.shareCopied);
                if (result === 'failed') setError(v.shareFailed);
              });
            }}
          />
        </>
      ) : null}
      {manager && voucher.status !== 'cancelled' ? (
        editDraft ? (
          <View style={styles.confirm}>
            <Text style={styles.subheading}>{v.edit}</Text>
            <VoucherHint
              label={`${t.navigation.more}: ${v.edit}`}
              text={voucher.neverExpires ? us.editHint : v.editHint}
            />
            {voucher.neverExpires ? null : (
              <Input
                editable={!busy}
                error={dateError ? editError : undefined}
                label={v.validUntilField}
                value={editUntil}
                onChange={(until) => {
                  setEditDraft((draft) => draft && { ...draft, until });
                  if (dateError) setEditError('');
                }}
              />
            )}
            <Input
              editable={!busy}
              label={v.recipient}
              value={editRecipient}
              onChange={(recipient) => setEditDraft((draft) => draft && { ...draft, recipient })}
            />
            <Input
              editable={!busy}
              label={v.note}
              value={editNote}
              onChange={(note) => setEditDraft((draft) => draft && { ...draft, note })}
            />
            <PaymentMethodPicker
              t={t}
              label={v.paymentLabel}
              value={editPayment}
              onChange={(payment) => setEditDraft((draft) => draft && { ...draft, payment })}
              disabled={busy}
            />
            {editError && !dateError ? <ErrorText>{editError}</ErrorText> : null}
            <View style={styles.buttons}>
              <Button label={v.editSave} busy={busy} onPress={() => trackWrite(saveEdit())} />
              <Button
                kind="link"
                label={v.editCancel}
                disabled={busy}
                onPress={() => {
                  clearEdit();
                  setEditError('');
                }}
              />
            </View>
          </View>
        ) : (
          <Button kind="secondary" label={v.edit} onPress={startEdit} />
        )
      ) : null}
      <Text style={styles.subheading}>{v.uses}</Text>
      {uses.length === 0 ? (
        <Text style={styles.muted}>{v.noUses}</Text>
      ) : (
        uses.map((u) => (
          <View key={u.id} style={styles.use}>
            <Text style={[styles.muted, u.undoneDate ? styles.undone : null]}>
              {fill(v.useLine, {
                amount: money(u.amountGrosze),
                date: dayTitle(u.date, locale),
                time: clockText(u.time),
              })}
              {u.byName ? ` · ${u.byName}` : ''}
              {u.note ? ` · ${u.note}` : ''}
              {u.cashOut ? ` · ${us.paidOut}` : ''}
            </Text>
            {u.undoneDate ? (
              <Text style={styles.text}>
                {fill(v.undoneMark, { date: dayTitle(u.undoneDate, locale) })}
                {u.undoneByName ? ` · ${u.undoneByName}` : ''}
              </Text>
            ) : manager && voucher.status !== 'cancelled' ? (
              undoing === u.id ? (
                <View style={styles.confirm}>
                  <Text style={styles.text}>
                    {fill(u.cashOut ? us.undoAsk : v.undoAsk, { amount: money(u.amountGrosze) })}
                  </Text>
                  {undoError ? <ErrorText>{undoError}</ErrorText> : null}
                  <View style={styles.buttons}>
                    <Button
                      kind="secondary"
                      label={u.cashOut ? us.undo : v.undoYes}
                      busy={busy}
                      onPress={() => trackWrite(undo(u.id, u.amountGrosze, u.cashOut))}
                    />
                    <Button
                      kind="link"
                      label={v.undoNo}
                      disabled={busy}
                      onPress={() => setUndoing(null)}
                    />
                  </View>
                </View>
              ) : (
                <Button
                  kind="link"
                  label={u.cashOut ? us.undo : v.undoUse}
                  a11yLabel={`${u.cashOut ? us.undo : v.undoUse} ${money(u.amountGrosze)}`}
                  onPress={() => {
                    setInfo('');
                    setUndoError('');
                    setUndoing(u.id);
                  }}
                />
              )
            ) : null}
          </View>
        ))
      )}
      {cashing !== null ? (
        <OrderSheet
          title={fill(us.ask, { amount: money(cashing) })}
          back={t.clientCard.cancel}
          busy={saving}
          onClose={closeCash}
        >
          <Text style={styles.text}>{us.hint}</Text>
          {cashError ? <ErrorText>{cashError}</ErrorText> : null}
          <Button
            label={fill(us.yes, { amount: money(cashing) })}
            busy={saving}
            onPress={() => trackWrite(cashOut(cashing))}
          />
          <Button
            kind="secondary"
            label={t.clientCard.cancel}
            disabled={saving}
            onPress={closeCash}
          />
        </OrderSheet>
      ) : null}
    </Card>
  );
}

/**
 * Task 492: "Bony podarunkowe" in the business app, as in the cabinet (491). Everyone in the salon
 * checks a voucher by the code the client shows and takes a payment with it; owners and managers
 * also sell vouchers, see the ones sold and cancel one sold by mistake (the server checks).
 * Vouchers ordered in the client app wait here to be paid for; a specialist sees them and may sell
 * with the owner's right "Może sprzedawać bony" (`canSell`), without the list and the totals.
 */
export function VouchersScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone?: string;
  /** Owners and managers always may. */
  canSell?: boolean;
  onBack: () => void;
}) {
  const { api, t, locale, salon, onBack } = props;
  const v = t.vouchers;
  const w = orderWords[locale];
  const manager = salon.role !== 'staff';
  const canSell = manager || !!props.canSell;
  const [orders, setOrders] = useState<GiftVoucherOrder[]>([]);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [paying, setPaying] = useState<GiftVoucherOrder | null>(null);
  const [orderInfo, setOrderInfo] = useState<{ text: string; paid: boolean } | null>(null);
  const ordersRead = useRef(0);
  const loadOrders = useCallback(async () => {
    if (!canSell) return;
    const request = ++ordersRead.current;
    try {
      const next = await api.voucherOrders(salon.orgId, salon.locationId);
      if (request !== ordersRead.current) return;
      setOrders(next.orders ?? []);
      setOrdersFailed(false);
    } catch (e) {
      // A server without this feature yet has nothing waiting.
      if (request === ordersRead.current)
        setOrdersFailed(!(e instanceof ApiError && e.status === 404));
    }
  }, [api, canSell, salon.orgId, salon.locationId]);
  useEffect(() => {
    if (paying) return;
    void loadOrders();
    // The client may be ordering at the counter right now.
    const timer = setInterval(() => void loadOrders(), 15_000);
    return () => {
      ordersRead.current++;
      clearInterval(timer);
    };
  }, [loadOrders, paying]);
  const money = (n: number) => formatPrice(n, salon.currency, locale);
  const [code, setCode] = useFormDraft('vouchers.code', '');
  const [lookup, setLookup, clearLookup] = useFormDraft<{ id: string } | { code: string } | null>(
    'vouchers.lookup',
    null,
  );
  const [found, setFound] = useState<GiftVoucherDetails | null>(null);
  const currentCard = useRef<GiftVoucher | undefined>(undefined);
  useEffect(() => {
    currentCard.current = found?.voucher;
  }, [found]);
  const [checkError, setCheckError] = useState('');
  const [checking, setChecking] = useState(false);
  const [lookupRevision, setLookupRevision] = useState(0);
  const [list, setList] = useState<GiftVoucherList | null>(null);
  const [listError, setListError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const listRequest = useRef(0);
  const mounted = useRef(false);
  const selection = salonSelectionKey(salon);
  const ledger = useRef<GiftVoucherList | null>(null);
  const [sale, setSale, clearSale] = useFormDraft<{
    amount?: string;
    validUntil?: string;
    recipient?: string;
    note?: string;
    payment?: PaymentMethod | null;
  }>('vouchers.sale', {});
  const { amount = '', validUntil = '', recipient = '', note = '', payment = null } = sale;
  const [invalidAmount, setInvalidAmount] = useState(false);
  const [dateError, setDateError] = useState<'wrongDate' | 'errorDatePast' | null>(null);
  const [sellError, setSellError] = useState('');
  const [sold, setSold] = useState<GiftVoucher | null>(null);
  const [saleOpen, setSaleOpen] = useState(false);
  const [saleOffline, setSaleOffline] = useState(false);
  const [reviewDraft, setReviewSale, clearReview] = useFormDraft('vouchers.reviewSale', false);
  // Without the list there is nothing to compare: selling again with the same key is safe.
  const reviewSale = manager && reviewDraft;
  const sellingRef = useRef(false);
  const [selling, setSelling] = useState(false);
  const saleGrosze = voucherAmount(amount, 'sale');
  const neverExpires = salon.country === 'US';
  const saleUntil = neverExpires ? null : parseValidUntil(validUntil);
  const saleBody =
    saleGrosze === null || saleUntil === undefined
      ? null
      : {
          amountGrosze: saleGrosze,
          validUntil: saleUntil,
          recipient: recipient.trim() || null,
          note: note.trim() || null,
          ...(payment ? { paymentMethod: payment } : {}),
        };
  const {
    attempt: saleAttempt,
    begin: beginSale,
    finish: finishSale,
    clearAttempt: clearSaleAttempt,
  } = useVoucherRetry('vouchers.saleRetry', saleBody, !amount.trim(), selling);
  useEffect(() => {
    if (!list || !saleAttempt || selling || !saleListed(list, saleAttempt)) return;
    // The next sale is a new one. If the list was already checked, it has to be looked at again.
    clearSaleAttempt();
    setReviewSale(true);
  }, [list, saleAttempt, selling, clearSaleAttempt, setReviewSale]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const cancellingRef = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const [info, setInfo] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInfo, setCsvInfo] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  const load = useCallback(
    async (reuse = false) => {
      if (!manager || !mounted.current) return;
      setSaleOffline(false);
      const request = ++listRequest.current;
      setLoadingList(true);
      try {
        await writes.waitFor(salon, 'list');
        if (request !== listRequest.current) return;
        const read = async () => {
          const result = await api.giftVouchers(salon.orgId, salon.locationId);
          // Reject incomplete totals before caching the ledger or comparing a pending sale.
          if (
            !Array.isArray(result?.vouchers) ||
            !result.vouchers.every(readableVoucher) ||
            !Number.isSafeInteger(result.activeBalanceGrosze) ||
            !result.expiringSoon?.until ||
            !Number.isSafeInteger(result.expiringSoon.count) ||
            !Number.isSafeInteger(result.expiringSoon.balanceGrosze)
          ) {
            throw new ApiError(502, 'Incomplete voucher list');
          }
          return result;
        };
        // A sale changes list membership. Show the receipt's ledger now and check
        // for sales from other counters on the next visit.
        const next = reuse ? await voucherLists.read(salon, read, selection) : await read();
        if (request !== listRequest.current) return;
        ledger.current = next;
        setList(next);
        setLoadError('');
      } catch (e) {
        if (request === listRequest.current) setLoadError(voucherErrorText(e, t));
      } finally {
        if (request === listRequest.current) setLoadingList(false);
      }
    },
    [api, manager, salon, selection, t],
  );

  useEffect(() => {
    mounted.current = true;
    void load(true);
    return () => {
      mounted.current = false;
      listRequest.current++;
    };
  }, [load]);

  const updateList = useCallback(
    (voucher: GiftVoucher) => {
      if (!manager) return;
      const current = ledger.current;
      const updated = current && replaceVoucher(current, voucher);
      // A code lookup can reach a voucher outside the latest 500. Only the server knows its prior contribution.
      if (!updated || current === updated) {
        voucherLists.clear(salon);
        void load();
        return;
      }
      listRequest.current++;
      setLoadingList(false);
      ledger.current = updated;
      voucherLists.set(salon, updated, selection);
      setList(updated);
    },
    [manager, salon, selection, load],
  );

  // Give the connection time to recover. A manual retry only reads the list too.
  useEffect(() => {
    if (!saleOffline) return;
    const timer = setTimeout(() => void load(), 2000);
    return () => clearTimeout(timer);
  }, [saleOffline, load]);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    if (paying) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, paying]);

  /**
   * Task 495: "CSV bonów" — shared or saved like the other CSV files of the app; task 535: "CSV
   * płatności bonami" the same way.
   */
  async function downloadCsv(uses = false) {
    if (csvBusy) return;
    setCsvBusy(true);
    setCsvInfo('');
    try {
      const file = uses
        ? await api.giftVoucherUsesCsv(salon.orgId, salon.locationId, locale)
        : await api.giftVouchersCsv(salon.orgId, salon.locationId, locale);
      const result = await shareCsv(file, csvTools());
      setCsvInfo(result === 'failed' ? v.csvFailed : '');
    } catch (e) {
      setCsvInfo(voucherErrorText(e, t));
    } finally {
      setCsvBusy(false);
    }
  }

  useEffect(() => {
    if (!lookup) return;
    const controller = screenRead(() => setLookupRevision((n) => n + 1));
    let live = true;
    setChecking(true);
    setCheckError('');
    const request = writes
      .waitFor(salon, 'code' in lookup ? 'code:' + lookup.code : 'id:' + lookup.id)
      .then(() =>
        'code' in lookup
          ? api.giftVoucherByCode(salon.orgId, salon.locationId, lookup.code, controller.signal)
          : api.giftVoucher(salon.orgId, salon.locationId, lookup.id, controller.signal),
      );
    request.then(
      (details) => {
        if (!live) return;
        if (
          !readableVoucher(details?.voucher) ||
          !Array.isArray(details.uses) ||
          !details.uses.every(
            (use) => use?.id && use.date && use.time && Number.isSafeInteger(use.amountGrosze),
          )
        ) {
          setCheckError(t.error.generic);
          setChecking(false);
          return;
        }
        // A lookup started before cancellation can finish after the receipt.
        const row = ledger.current?.vouchers.find((item) => item.id === details.voucher.id);
        setFound(row?.status === 'cancelled' ? { ...details, voucher: row } : details);
        setChecking(false);
      },
      (e) => {
        if (!live) return;
        setCheckError(voucherErrorText(e, t));
        setChecking(false);
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [api, salon.orgId, salon.locationId, lookup, lookupRevision, t]);

  function check() {
    const wanted = voucherLookupCode(code);
    if (!wanted) {
      clearLookup();
      setFound(null);
      setChecking(false);
      setCheckError(code.trim() ? v.notFound : fill(t.salon.missing, { list: codeLabel }));
      return;
    }
    setCheckError('');
    if (found?.voucher.code !== wanted) setFound(null);
    setLookup({ code: wanted });
  }

  async function sell() {
    if (sellingRef.current || reviewSale) return;
    setSellError('');
    setSold(null);
    setInvalidAmount(saleGrosze === null);
    setDateError(saleUntil === undefined ? 'wrongDate' : null);
    if (!saleBody) return;
    voucherLists.clear(salon);
    sellingRef.current = true;
    setSelling(true);
    setReviewSale(true);
    const key = beginSale(saleBody, {
      priorSale: newestSale(ledger.current, saleBody.amountGrosze),
    });
    try {
      const voucher = await api.sellGiftVoucher(salon.orgId, salon.locationId, saleBody, key);
      // An incomplete receipt may still represent a committed sale. Keep the retry key.
      if (!readableVoucher(voucher) || voucher.amountGrosze !== saleBody.amountGrosze) {
        throw new ApiError(502, 'Invalid voucher receipt');
      }
      finishSale(key);
      setReviewSale(false);
      setSold(voucher);
      setList((current) => (current?.vouchers.length ? current : null));
      clearSale();
      void load();
    } catch (e) {
      if (!manager && (e instanceof OfflineError || uncertainVoucherWrite(e))) {
        setSellError(w.saleNotConfirmed);
      } else if (e instanceof OfflineError) {
        setSaleOffline(true);
      } else if (uncertainVoucherWrite(e)) {
        void load();
      } else {
        setReviewSale(false);
        if (e instanceof ApiError && e.code === 'VOUCHER_DATE_PAST') setDateError('errorDatePast');
        else setSellError(voucherErrorText(e, t));
      }
    } finally {
      sellingRef.current = false;
      setSelling(false);
    }
  }

  /**
   * "Lista sprawdzona". The key stays only when the list was compared and does not have the sale:
   * selling again is then a retry of it (the first request may still be on its way).
   */
  function checkedList() {
    clearReview();
    if (saleAttempt?.priorSale === undefined) clearSaleAttempt();
  }

  /** Task 503: "Pokaż" — the voucher's card from the list, without typing the code. */
  const show = useCallback(
    (voucher: GiftVoucher) => {
      setCheckError('');
      setFound(null);
      setLookup({ id: voucher.id });
      setCode(voucher.code);
      scroll.current?.scrollTo({ y: 0, animated: true });
    },
    [setLookup, setCode],
  );

  const ask = useCallback((id: string | null) => {
    if (cancellingRef.current) return;
    setInfo('');
    setConfirm(id);
  }, []);

  const cancel = useCallback(
    async (voucher: GiftVoucher) => {
      if (cancellingRef.current) return;
      voucherLists.clear(salon);
      cancellingRef.current = true;
      setCancelling(true);
      setInfo('');
      setListError('');
      try {
        const cancelled = await api.cancelGiftVoucher(salon.orgId, salon.locationId, voucher.id);
        setFound((current) =>
          current?.voucher.id === voucher.id ? { ...current, voucher: cancelled } : current,
        );
        setInfo(fill(v.cancelled, { code: voucher.code }));
        setConfirm(null);
        updateList(cancelled);
        // After a lost payment receipt the card and the ledger can disagree.
        // Keep the confirmed cancellation visible even if reconciliation fails.
        const card = currentCard.current;
        if (card?.id === voucher.id && card.balanceGrosze !== voucher.balanceGrosze) {
          voucherLists.clear(salon);
          void load();
        }
      } catch (e) {
        setListError(voucherErrorText(e, t));
      } finally {
        cancellingRef.current = false;
        setCancelling(false);
      }
    },
    [api, salon, v.cancelled, t, updateList, load],
  );

  const rows = useMemo(
    () =>
      list?.vouchers.map((x, i) => (
        <VoucherRow
          key={x.id}
          x={x}
          divider={i > 0}
          t={t}
          locale={locale}
          salon={salon}
          until={list.expiringSoon.until}
          confirm={confirm === x.id}
          cancelling={confirm === x.id && cancelling}
          show={show}
          ask={ask}
          cancel={cancel}
        />
      )),
    [list, t, locale, salon, confirm, cancelling, show, ask, cancel],
  );

  if (paying)
    return (
      <VoucherPayment
        api={api}
        t={t}
        w={w}
        locale={locale}
        salon={salon}
        order={paying}
        onBack={() => setPaying(null)}
        onDone={(paid, text) => {
          setOrders((current) => current.filter((order) => order.id !== paying.id));
          setOrderInfo({ paid, text: text ?? orderDone(paying, salon.currency, locale, w) });
          setCode('');
          setPaying(null);
          voucherLists.clear(salon);
          void load();
        }}
      />
    );

  // The same field finds an order by its number or name, and a voucher by its code.
  const searching = orders.length > 0;
  const shownOrders = findOrders(orders, code);
  const codeLabel = searching ? w.search : v.code;
  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ alignSelf: 'flex-start' }}>
        <Button kind="link" label={v.back} onPress={onBack} />
      </View>
      <Heading>{v.title}</Heading>

      {searching ? null : (
        <Text role="heading" aria-level={2} style={styles.subheading}>
          {v.checkTitle}
        </Text>
      )}
      <Input
        error={checkError}
        label={codeLabel}
        value={code}
        onChange={(value) => {
          clearLookup();
          setFound(null);
          setChecking(false);
          setCode(value);
          setCheckError('');
        }}
        caps={!searching}
      />
      {!searching || found || checking || (code.trim() && !shownOrders.length) ? (
        <Button label={v.check} busy={checking} onPress={check} />
      ) : null}

      {checkError && lookup ? (
        <Button
          kind="secondary"
          label={t.retry}
          busy={checking}
          onPress={() => setLookupRevision((n) => n + 1)}
        />
      ) : null}
      {found ? (
        <VoucherCard
          key={found.voucher.id}
          api={api}
          t={t}
          locale={locale}
          salon={salon}
          details={found}
          refreshing={checking}
          onRefresh={() => {
            setLookupRevision((revision) => revision + 1);
            voucherLists.clear(salon);
            void load();
          }}
          onChange={(next) => {
            setFound((current) => (current?.voucher.id === next.voucher.id ? next : current));
            updateList(next.voucher);
          }}
        />
      ) : null}

      {orderInfo ? (
        orderInfo.paid ? (
          <Text role="status" style={styles.info}>
            {orderInfo.text}
          </Text>
        ) : (
          <ErrorText>{orderInfo.text}</ErrorText>
        )
      ) : null}
      {ordersFailed && !orders.length ? (
        <>
          <ErrorText>{w.ordersFailed}</ErrorText>
          <Button
            kind="link"
            label={t.retry}
            a11yLabel={`${t.retry}: ${w.item}`}
            onPress={loadOrders}
          />
        </>
      ) : null}
      {searching ? (
        <WaitingOrders
          orders={shownOrders}
          count={orders.length}
          today={todayIn(props.timeZone)}
          currency={salon.currency}
          locale={locale}
          w={w}
          onPay={(order) => {
            setOrderInfo(null);
            setPaying(order);
          }}
        />
      ) : null}

      {searching ? null : <VoucherHint label={`${t.navigation.more}: ${v.title}`} text={v.hint} />}

      {canSell ? (
        <>
          <Button
            kind="secondary"
            label={v.newTitle}
            expanded={saleOpen}
            disabled={selling}
            onPress={() => setSaleOpen((open) => !open)}
          />
          {saleOpen ? (
            <>
              <Input
                editable={!selling}
                error={invalidAmount ? v.wrongAmount : undefined}
                label={v.amount}
                value={amount}
                onChange={(amount) => {
                  setSale((draft) => ({ ...draft, amount }));
                  setInvalidAmount(false);
                }}
                numeric
              />
              {neverExpires ? null : (
                <Input
                  editable={!selling}
                  error={dateError ? v[dateError] : undefined}
                  label={v.validUntilField}
                  value={validUntil}
                  onChange={(validUntil) => {
                    setSale((draft) => ({ ...draft, validUntil }));
                    setDateError(null);
                  }}
                />
              )}
              <Input
                editable={!selling}
                label={v.recipient}
                value={recipient}
                onChange={(recipient) => setSale((draft) => ({ ...draft, recipient }))}
              />
              <Input
                editable={!selling}
                label={v.note}
                value={note}
                onChange={(note) => setSale((draft) => ({ ...draft, note }))}
              />
              <PaymentMethodPicker
                t={t}
                label={v.paymentLabel}
                value={payment}
                onChange={(payment) => setSale((draft) => ({ ...draft, payment }))}
                disabled={selling}
              />
              <VoucherHint label={`${t.navigation.more}: ${v.paymentLabel}`} text={v.paymentHint} />
              {sellError ? <ErrorText>{sellError}</ErrorText> : null}
              {reviewSale && !selling ? (
                <>
                  <ErrorText>{v.checkSale}</ErrorText>
                  <Button
                    kind="secondary"
                    label={saleOffline ? t.retry : v.checkedList}
                    disabled={!saleOffline && (!list || loadingList || !!loadError)}
                    onPress={saleOffline ? () => void load() : checkedList}
                  />
                </>
              ) : null}
              <Button
                label={v.sell}
                disabled={reviewSale && !saleOffline}
                busy={selling}
                onPress={
                  saleOffline ? () => void load() : () => writes.track(salon, 'list', sell())
                }
              />
            </>
          ) : null}
          {sold ? (
            <Text role="status" style={styles.info}>
              {fill(v.sold, { code: sold.code })}
            </Text>
          ) : null}
        </>
      ) : null}
      {salon.role === 'owner' ? (
        <VoucherSelling api={api} t={t} w={w} locale={locale} salon={salon} />
      ) : null}
      {manager ? (
        <>
          <Text role="heading" aria-level={2} style={styles.subheading}>
            {v.listTitle}
          </Text>
          {listError ? <ErrorText>{listError}</ErrorText> : null}
          {loadError ? (
            <>
              <ErrorText>{loadError}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                busy={loadingList}
                onPress={() => void load()}
              />
            </>
          ) : null}
          {info ? (
            <Text role="status" style={styles.info}>
              {info}
            </Text>
          ) : null}
          {list === null ? (
            loadError ? null : (
              <Text style={styles.muted}>{t.loading}</Text>
            )
          ) : list.vouchers.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {v.empty}
            </Text>
          ) : (
            <>
              <Text style={styles.text}>
                {fill(v.activeTotal, { amount: money(list.activeBalanceGrosze) })}
              </Text>
              {list.expiringSoon.count > 0 ? (
                <Text style={styles.warn}>
                  {fill(v.expiringTotal, {
                    count: String(list.expiringSoon.count),
                    amount: money(list.expiringSoon.balanceGrosze),
                  })}
                </Text>
              ) : null}
              <Button kind="secondary" label={csvBusy ? t.loading : v.csv} onPress={downloadCsv} />
              <Button
                kind="secondary"
                label={csvBusy ? t.loading : v.usesCsv}
                onPress={() => downloadCsv(true)}
              />
              {csvInfo ? <Text style={styles.muted}>{csvInfo}</Text> : null}
              <Card>{rows}</Card>
            </>
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

const VoucherRow = memo(function VoucherRow({
  x,
  divider,
  t,
  locale,
  salon,
  until,
  confirm,
  cancelling,
  show,
  ask,
  cancel,
}: {
  x: GiftVoucher;
  divider: boolean;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  until: string;
  confirm: boolean;
  cancelling: boolean;
  show: (voucher: GiftVoucher) => void;
  ask: (id: string | null) => void;
  cancel: (voucher: GiftVoucher) => Promise<void>;
}) {
  const v = t.vouchers;
  const currency = salon.currency;
  return (
    <View style={[styles.row, divider && styles.divider]}>
      <VoucherSummary voucher={x} t={t} locale={locale} currency={currency} until={until} />
      <Button
        kind="link"
        label={v.show}
        a11yLabel={`${v.show} ${x.code}`}
        onPress={() => show(x)}
      />
      {x.status === 'active' ? (
        confirm ? (
          <View style={styles.confirm}>
            <Text style={styles.text}>{fill(v.cancelAsk, { code: x.code })}</Text>
            <View style={styles.buttons}>
              <Button
                kind="secondary"
                label={v.cancelYes}
                disabled={cancelling}
                onPress={() => writes.track(salon, 'list', cancel(x))}
              />
              <Button
                kind="link"
                label={v.cancelNo}
                disabled={cancelling}
                onPress={() => ask(null)}
              />
            </View>
          </View>
        ) : (
          <Button
            kind="link"
            label={v.cancel}
            disabled={cancelling}
            a11yLabel={`${v.cancel} ${x.code}`}
            onPress={() => ask(x.id)}
          />
        )
      ) : null}
    </View>
  );
});

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  field: { gap: 4 },
  label: { color: colors.muted, fontSize: 14 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  subheading: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
    marginTop: 8,
    // The space at a line break must not hang outside the box in a browser.
    ...(Platform.OS === 'web' && ({ whiteSpace: 'normal' } as TextStyle)),
  },
  code: { fontSize: 16, fontWeight: '700', color: colors.ink, letterSpacing: 1 },
  text: { color: colors.ink, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 14 },
  info: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  warn: { color: colors.danger, fontSize: 14, fontWeight: '600' },
  row: { paddingVertical: 10, gap: 4 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  confirm: { gap: 6 },
  use: { gap: 2 },
  undone: { textDecorationLine: 'line-through' },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
}));
