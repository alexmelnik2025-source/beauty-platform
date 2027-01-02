import { clockText, offersBlik } from '../american';
import { memo, useMemo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { moneyLocale } from '../money';
import { BackHandler, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { offeredMethods } from '../payment';
import type {
  AppointmentDetail,
  BusinessApi,
  Checkout,
  DaySettlement,
  Locale,
  Shift,
  TillClose,
} from '../api';
import { screenRead } from '../network';
import { amountDigits, formatPrice } from '../day';
import { normalizeAmount, parseTillAmount } from '../tillCheck';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { fiscalReport, settlementFailure, shiftLabel } from '../settlement';
import { cashInput } from '../tillClose';
import { splitMoney, splitVoucher } from '../checkout';
import { parseTip, tipInput } from '../tip';
import { typedVoucher, voucherRefusal } from '../vouchers';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { settlementMode, shortDate } from '../settleWindow';
import type { SalonChoice } from './SalonsScreen';
import { salesTaxWords } from './salesTaxWords';
import { ToHandSection } from './ToHandSection';
import { withNetworkTimeout } from './HistoryScreen';
import { type CloseInput, dayRead, matchesClose, useDayRead } from './TillCloseSection';
import { DayCloseButton } from './DaySummaryScreen';
import { DayNotes, PaymentNote, TipAndNote } from './PaymentNote';
import { VisitActionLayout } from './VisitActionLayout';
import { type RestMethod, useVoucherBalance, VoucherSplit } from './VoucherSplit';
import { themedStyles } from '../theme';

type Props = { api: BusinessApi; salon: SalonChoice; date: string; t: Dictionary; locale: Locale };
type VisitCustomer = NonNullable<AppointmentDetail['customer']>;
type Money = (value: number) => string;
type Visit = Shift['visits'][number];
type Method = Exclude<Checkout['method'], 'mixed'>;
/** What is typed for one visit. The choices belong to the visit as it was when they were made. */
type PaymentDraft = {
  version: number;
  method?: Method;
  payout?: boolean;
  restMethod?: RestMethod;
  tip?: string;
  note?: string;
  code?: string;
};
type TillForm = {
  counted: string;
  total: string;
  split: boolean;
  services: string;
  products: string;
};
/** One day at a time: the saved draft stays small and never fills another day. */
type SettlementDraft = {
  date: string;
  visits: Record<string, PaymentDraft>;
  /** `closedAt`: the close these amounts started from. */
  till?: TillForm & { closedAt?: string };
};
const emptyTill: TillForm = { counted: '', total: '', split: false, services: '', products: '' };

function closedTill(close: NonNullable<TillClose['close']>): TillForm {
  const f = close.fiscal;
  const split = f?.servicesGrosze != null && f.productsGrosze != null;
  return {
    counted: cashInput(close.countedCashGrosze),
    total: f ? cashInput(f.totalGrosze) : '',
    split,
    services: split ? cashInput(f.servicesGrosze!) : '',
    products: split ? cashInput(f.productsGrosze!) : '',
  };
}

/** Without counting there is no till on the screen of an owner or a manager, only the shifts. */
const title = (p: Props, countCash: boolean) => {
  const w = p.t.accounting;
  const name = p.salon.role === 'staff' ? w.myDay : countCash ? w.till : w.summary;
  return name + ' · ' + shortDate(p.date);
};

// Never interpret missing amounts or an absent list as a zero balance.
function completeDay(day: DaySettlement) {
  return (
    typeof day?.controlled === 'boolean' &&
    Number.isSafeInteger(day.servicesGrosze) &&
    Number.isSafeInteger(day.productsGrosze) &&
    (day.tipsGrosze === undefined || Number.isSafeInteger(day.tipsGrosze)) &&
    (day.notes === undefined ||
      (Array.isArray(day.notes) &&
        day.notes.every(
          (n) =>
            typeof n?.visitId === 'string' &&
            typeof n.staffId === 'string' &&
            typeof n.time === 'string' &&
            typeof n.customer === 'string' &&
            typeof n.note === 'string' &&
            Number.isSafeInteger(n.amountGrosze),
        ))) &&
    Array.isArray(day.staff) &&
    day.staff.every(
      (row) =>
        typeof row?.id === 'string' &&
        !!row.id.trim() &&
        typeof row.name === 'string' &&
        (!day.controlled || completeShift(row)),
    )
  );
}

function nonNegative(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function completeShift(row: Shift) {
  return (
    typeof row.snapshot === 'string' &&
    !!row.snapshot.trim() &&
    typeof row.settled === 'boolean' &&
    nonNegative(row.clients) &&
    Number.isSafeInteger(row.missing) &&
    (!row.settled || row.missing === 0) &&
    [row.cashGrosze, row.cardGrosze, row.totalGrosze].every(nonNegative) &&
    // Reversing a tip payout can make the net payout negative.
    Number.isSafeInteger(row.tipsOutGrosze) &&
    Number.isSafeInteger(row.cashGrosze + row.cardGrosze) &&
    Number.isSafeInteger(row.cashGrosze - row.tipsOutGrosze) &&
    Array.isArray(row.visits) &&
    row.visits.every(
      (v) =>
        typeof v?.id === 'string' &&
        !!v.id.trim() &&
        Number.isSafeInteger(v.version) &&
        typeof v.time === 'string' &&
        typeof v.customer === 'string' &&
        typeof v.completed === 'boolean' &&
        typeof v.paid === 'boolean' &&
        typeof v.marked === 'boolean' &&
        (v.ended === undefined || typeof v.ended === 'boolean') &&
        (v.noteLocked === undefined || typeof v.noteLocked === 'boolean') &&
        typeof v.tipPaidOut === 'boolean' &&
        (v.method === null || typeof v.method === 'string') &&
        [v.amountGrosze, v.dueGrosze, v.bonusGrosze, v.voucherGrosze, v.tipGrosze].every(
          nonNegative,
        ),
    ) &&
    row.missing === row.visits.filter((v) => !v.marked).length &&
    Number.isSafeInteger(row.visits.reduce((sum, v) => sum + v.tipGrosze, 0))
  );
}

export function SettlementEntry(
  props: Props & {
    reload: number;
    canReport: boolean;
    /** The cash of this day has been counted. */
    closed: boolean;
    open: () => void;
  },
) {
  const { api, salon, date, t, locale, reload, canReport } = props;
  const [day, setDay] =
    useState<Pick<DaySettlement, 'controlled' | 'countCash' | 'staff' | 'tipsGrosze' | 'notes'>>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = screenRead(() => retry((n) => n + 1));
    const { signal } = controller;
    async function load() {
      // Staff without earnings access can read the mode, but cannot open a simple-mode report.
      if (!canReport) {
        const location = await dayRead(signal, api.location(salon.orgId, salon.locationId, signal));
        if (!signal.aborted)
          setDay({ controlled: settlementMode(location) !== 'managers', staff: [] });
        return;
      }
      const data = await dayRead(
        signal,
        api.settlement(salon.orgId, salon.locationId, date, undefined, signal),
      );
      if (signal.aborted) return;
      if (
        !completeDay(data) ||
        data.date !== date ||
        (salon.role === 'staff' && data.scope !== 'own')
      )
        throw new Error();
      setDay(data);
    }
    void load().catch(() => {
      if (!signal.aborted) setDay(undefined);
    });
    return () => {
      controller.abort();
    };
  }, [api, salon, date, reload, canReport, attempt]);
  if (!day) return null;
  const money = (amount: number) =>
    new Intl.NumberFormat(moneyLocale(salon.currency, locale), {
      style: 'currency',
      currency: salon.currency,
      ...amountDigits(amount),
    }).format(amount / 100);
  const notes = <DayExtras day={day} t={t} money={money} />;
  if (day.controlled)
    return (
      <>
        <DayCloseButton
          label={
            salon.role !== 'staff' && (day.countCash ?? true) && !props.closed
              ? t.day.tillClose
              : title(props, day.countCash ?? true)
          }
          onPress={props.open}
        />
        {notes}
      </>
    );
  return notes;
}

/** Tips and payment notes of everybody the caller may see. */
function DayExtras({
  day,
  t,
  money,
}: {
  day: Pick<DaySettlement, 'staff' | 'tipsGrosze' | 'notes'>;
  t: Dictionary;
  money: Money;
}) {
  const names = new Map(day.staff.map((person) => [person.id, person.name]));
  return (
    <>
      {!!day.tipsGrosze && (
        <Card>
          <Line label={t.accounting.dayTips} value={money(day.tipsGrosze)} />
        </Card>
      )}
      <DayNotes
        notes={day.notes}
        t={t}
        money={money}
        staffName={names.size > 1 ? (id) => names.get(id) : undefined}
      />
    </>
  );
}

function Line({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={s.label}>{label}</Text>
      <Text style={[s.bold, warn && s.warn]}>{value}</Text>
    </View>
  );
}

function Field({
  label,
  value,
  set,
  invalid,
  t,
  numeric = true,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  invalid?: boolean | string;
  t: Dictionary;
  numeric?: boolean;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={set}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        autoCapitalize={numeric ? 'none' : 'characters'}
        style={[s.input, invalid && { borderColor: colors.danger }]}
      />
      {invalid && (
        <ErrorText>! {typeof invalid === 'string' ? invalid : t.checkout.invalid}</ErrorText>
      )}
    </View>
  );
}

type Failure = { visitId?: string; message: string; kind: ReturnType<typeof settlementFailure> };

function VisitPayment({
  api,
  salon,
  locale,
  failure,
  clearFailure,
  visit: v,
  t,
  money,
  busy,
  pay,
  noShow,
  note,
  saveNote,
  toHand,
  draft,
  edit,
}: Pick<Props, 'api' | 'salon' | 'locale'> & {
  failure?: Failure;
  clearFailure: () => void;
  visit: Visit;
  t: Dictionary;
  money: Money;
  busy: boolean;
  /** The note is left out when it did not change. */
  pay: (method: Method, checkout: Checkout, note?: string | null) => Promise<void>;
  noShow: () => Promise<void>;
  note: string;
  saveNote: (note: string | null) => Promise<unknown>;
  /** Products the client put aside: handed over before the payment, so the sum has them. */
  toHand?: ReactNode;
  /** Kept on the phone until the visit is settled, so closing the app does not lose it. */
  draft?: PaymentDraft;
  edit: (change: Partial<PaymentDraft>) => void;
}) {
  const { currency } = salon;
  const { width, fontScale } = useWindowDimensions();
  const { method, payout, restMethod } = draft?.version === v.version ? draft : {};
  const tip = (v.paid ? undefined : draft?.tip) ?? tipInput(v.tipGrosze);
  const noteText = draft?.note ?? note;
  const code = draft?.code ?? '';
  const tipGrosze = parseTip(normalizeAmount(tip));
  const refusal = failure?.kind === 'voucher' ? failure : undefined;
  const voucher = useVoucherBalance({ api, salon, visitId: v.id, code, t, refusal });
  const total = v.dueGrosze + (v.paid ? 0 : (tipGrosze ?? 0));
  const split =
    method === 'voucher' && voucher.balanceGrosze !== undefined
      ? splitVoucher(voucher.balanceGrosze, v.dueGrosze, total)
      : undefined;
  const rest = split?.rest ? restMethod : undefined;
  const ask = !v.paid && !!tipGrosze && (rest ?? method) !== 'cash';
  const labels = { ...t.visit.paymentMethods, voucher: t.checkout.voucher };
  // The last visit completes by itself only half an hour later: paying marks it as "came".
  const over = v.completed || !!v.ended;
  const canPay = over && !v.marked;
  const all: Method[] =
    v.paid && !v.marked ? ['cash', 'card', 'blik'] : ['cash', 'card', 'blik', 'voucher'];
  const methods = offeredMethods(all, v.method, method);
  const selected = v.method ?? method;
  return (
    <Card>
      <Line label={clockText(v.time) + ' ' + v.customer} value={money(v.amountGrosze)} />
      {!!v.taxGrosze && <Line label={salesTaxWords[locale].title} value={money(v.taxGrosze)} />}
      {v.bonusGrosze > 0 && (
        <Line label={'🔒 ' + t.visit.paymentMethods.bonusy} value={money(v.bonusGrosze)} />
      )}
      {v.voucherGrosze > 0 && <Line label={t.checkout.voucher} value={money(v.voucherGrosze)} />}
      {canPay && toHand}
      {!over ? (
        <Text style={s.muted}>{t.accounting.unfinished}</Text>
      ) : v.method === 'mixed' ? (
        <Text style={{ color: colors.text }}>
          {t.checkout.mixed} ({t.checkout.mixedHint})
        </Text>
      ) : v.method === 'transfer' || v.method === 'other' ? (
        <Text style={{ color: colors.text }}>{labels[v.method]}</Text>
      ) : (
        v.dueGrosze > 0 && (
          <View style={s.methods}>
            {methods.map((m) => {
              const active = m === selected;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  accessibilityLabel={labels[m]}
                  aria-pressed={active}
                  accessibilityState={{ selected: active, disabled: busy || !canPay }}
                  disabled={busy || !canPay}
                  onPress={() => {
                    clearFailure();
                    edit({ method: m, payout: undefined });
                  }}
                  style={[
                    s.method,
                    {
                      flexBasis:
                        // The longest name must not break inside the word.
                        width / fontScale < 280 ? '100%' : width / fontScale < 560 ? '42%' : '20%',
                    },
                    active ? s.active : canPay && !method && s.missing,
                  ]}
                >
                  <Text style={[s.choice, active ? s.light : canPay && !method && s.warn]}>
                    {labels[m]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )
      )}
      {v.marked || v.paid
        ? v.tipGrosze > 0 && (
            <Text style={s.muted}>
              {fill(t.visit.tipShown, { amount: money(v.tipGrosze) })}
              {v.tipPaidOut ? ' · ' + t.checkout.paidTips : ''}
            </Text>
          )
        : null}
      {v.marked && (
        <PaymentNote
          t={t}
          note={note}
          about={clockText(v.time) + ' ' + v.customer}
          save={v.noteLocked ? undefined : saveNote}
        />
      )}
      {v.ended && !method && (
        <Button
          kind="link"
          compact
          label={t.accounting.cameNot}
          a11yLabel={t.accounting.cameNot + ': ' + clockText(v.time) + ' ' + v.customer}
          disabled={busy}
          onPress={noShow}
        />
      )}
      {!method && failure && <ErrorText>{failure.message}</ErrorText>}
      {canPay &&
        (!method ? (
          <Text style={s.warn}>{t.accounting.missing}</Text>
        ) : (
          <>
            {method === 'voucher' && (
              <>
                <Field
                  t={t}
                  label={t.checkout.code}
                  value={code}
                  invalid={voucher.error || refusal?.message}
                  set={(value) => {
                    clearFailure();
                    edit({ code: value });
                  }}
                  numeric={false}
                />
                {voucher.loading && <Text style={s.muted}>{t.loading}</Text>}
                {split && (
                  <VoucherSplit
                    t={t}
                    locale={locale}
                    currency={currency}
                    balanceGrosze={voucher.balanceGrosze!}
                    split={split}
                    method={restMethod}
                    setMethod={(restMethod) => edit({ restMethod })}
                    disabled={busy}
                  />
                )}
              </>
            )}
            <TipAndNote
              t={t}
              currency={currency}
              tip={v.paid ? undefined : tip}
              setTip={(value) => {
                if (failure?.kind === 'input') clearFailure();
                edit({ tip: value });
              }}
              badTip={tipGrosze === null}
              note={noteText}
              setNote={(note) => edit({ note })}
            />
            {ask && (
              <>
                <Text style={{ color: colors.text }}>{t.checkout.out}</Text>
                <Button
                  kind="secondary"
                  label={t.checkout.now}
                  selected={payout === true}
                  onPress={() => edit({ payout: true })}
                />
                <Button
                  kind="secondary"
                  label={t.checkout.later}
                  selected={payout === false}
                  onPress={() => edit({ payout: false })}
                />
              </>
            )}
            {failure && failure.kind !== 'voucher' && <ErrorText>{failure.message}</ErrorText>}
            <Button
              disabled={
                busy ||
                tipGrosze === null ||
                (ask && payout === undefined) ||
                (method === 'voucher' && (!split?.voucher || (split.rest > 0 && !rest)))
              }
              label={
                t.checkout.settle +
                ' · ' +
                (split?.rest
                  ? splitMoney(split.voucher, split.rest, currency, locale)
                  : money(total))
              }
              onPress={() =>
                pay(
                  method,
                  {
                    method,
                    tipGrosze: tipGrosze ?? 0,
                    totalGrosze: v.dueGrosze + (tipGrosze ?? 0),
                    ...(ask ? { payTipNow: payout } : {}),
                    ...(split
                      ? {
                          voucherCode: typedVoucher(code)!,
                          voucherGrosze: split.voucher,
                          ...(rest ? { restMethod: rest } : {}),
                        }
                      : {}),
                  },
                  noteText.trim() === note ? undefined : noteText.trim() || null,
                )
              }
            />
          </>
        ))}
    </Card>
  );
}

/** Card and BLIK are one sum; a salon without BLIK has only the card. */
function cardLabel({ visits }: Shift, t: Dictionary) {
  const { card, blik } = t.visit.paymentMethods;
  return offersBlik() || visits.some((v) => v.method === 'blik') ? card + ' / ' + blik : card;
}

function ShiftTotals({ row, t, money }: { row: Shift; t: Dictionary; money: Money }) {
  const labels = t.visit.paymentMethods;
  const tips = row.visits.reduce((sum, v) => sum + v.tipGrosze, 0);
  return (
    <Card>
      <Line label={labels.cash} value={money(row.cashGrosze)} />
      <Line label={cardLabel(row, t)} value={money(row.cardGrosze)} />
      <Line label={t.accounting.total} value={money(row.cashGrosze + row.cardGrosze)} />
      {tips > 0 && <Line label={t.accounting.dayTips} value={money(tips)} />}
      {row.tipsOutGrosze !== 0 && (
        <>
          <Line label={t.accounting.tips} value={money(0 - row.tipsOutGrosze)} />
          <Line label={t.accounting.mine} value={money(row.cashGrosze - row.tipsOutGrosze)} />
        </>
      )}
    </Card>
  );
}

const ShiftCard = memo(function ShiftCard({
  person,
  t,
  money,
  manager,
  owner,
  busy,
  stale,
  select,
  unlock,
}: {
  person: Shift;
  t: Dictionary;
  money: Money;
  manager: boolean;
  owner: boolean;
  busy: boolean;
  stale: boolean;
  select: (id: string) => void;
  unlock: (id: string) => void;
}) {
  const w = t.accounting;
  return (
    <Card>
      <View style={s.row}>
        <Text style={s.bold}>{person.name}</Text>
        <Text style={[s.bold, { color: person.settled ? colors.success : colors.danger }]}>
          {person.settled ? w.done : w.pending}
        </Text>
      </View>
      <Text style={s.muted}>
        {w.visits} · {person.visits.length}
        {person.missing ? ' · ' + w.missing + ' ' + person.missing : ''}
      </Text>
      <Line label={t.visit.paymentMethods.cash} value={money(person.cashGrosze)} />
      <Line label={cardLabel(person, t)} value={money(person.cardGrosze)} />
      {!!person.tipsOutGrosze && <Line label={w.tips} value={money(-person.tipsOutGrosze)} />}
      {(!manager || !person.settled) && (
        <Button
          label={manager ? fill(w.cover, { name: person.name }) : w.myDay + ' · ' + person.name}
          kind="link"
          disabled={busy}
          onPress={() => select(person.id)}
        />
      )}
      {owner && person.canUnlock && !person.settled && (
        <Button
          kind="secondary"
          label={fill(t.reminder.unlock, { name: person.name })}
          disabled={busy || stale}
          onPress={() => unlock(person.id)}
        />
      )}
    </Card>
  );
});

type ScreenProps = Props & {
  timeZone: string;
  /** Tells whether the specialist has finished every shift of this day. */
  onBack: (settled: boolean) => void;
};

export function SettlementScreen(props: ScreenProps) {
  const { orgId, locationId, role } = props.salon;
  return <SettlementDay key={JSON.stringify([orgId, locationId, role, props.date])} {...props} />;
}

function SettlementDay(props: ScreenProps) {
  const { api, salon, date, t, locale, onBack } = props;
  const w = t.accounting;
  const { orgId, locationId } = salon;
  const manager = salon.role !== 'staff';
  const [day, setDay] = useState<DaySettlement>();
  /** Visits with products put aside and still waiting. */
  const [waitingFor, setWaitingFor] = useState<ReadonlySet<string>>(new Set());
  const [till, setTill] = useState<TillClose>();
  const [selected, select] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const pending = useRef(false);
  const came = useRef(new Map<string, number>());
  const stale = failure?.kind === 'refresh';
  function clearFailure() {
    setFailure((current) => (current?.kind === 'refresh' ? current : undefined));
  }
  const [kept, setDraft] = useFormDraft<SettlementDraft | null>('settlement', null);
  const draft = kept?.date === date ? kept : undefined;
  const restored = useRef(draft);
  const change = useCallback(
    (next: (draft: SettlementDraft) => SettlementDraft) =>
      setDraft((prev) => next(prev?.date === date ? prev : { date, visits: {} })),
    [setDraft, date],
  );
  /** The amounts of the last close: shown until somebody types over them. */
  const [closedForm, setClosedForm] = useState(emptyTill);
  const { counted, total, split, services, products } = draft?.till ?? closedForm;
  const [saved, setSaved] = useState(false);
  const submitted = useRef<CloseInput | null>(null);
  const begin = useDayRead();
  const beginTill = useDayRead();
  const [revision, retry] = useState(0);
  const loaded = useRef(false);
  const money = useMemo(
    () => (amount: number) => formatPrice(amount, salon.currency, locale),
    [salon.currency, locale],
  );
  const refresh = useCallback(
    async (initial = false) => {
      // Each request needs its own timeout/retry registration in BusinessNetwork.
      const retryDay = () => retry((n) => n + 1);
      const shiftRead = begin(retryDay);
      const tillRead = manager ? beginTill(retryDay) : undefined;
      const { signal } = shiftRead;
      const [data, view, orders] = await Promise.all([
        dayRead(signal, api.settlement(orgId, locationId, date, undefined, signal)).catch(
          (error) => {
            if (!signal.aborted) tillRead?.abort();
            throw error;
          },
        ),
        tillRead &&
          dayRead(tillRead.signal, api.tillClose(orgId, locationId, date, tillRead.signal)).catch(
            (error) => {
              if (!tillRead.signal.aborted) shiftRead.abort();
              throw error;
            },
          ),
        // The day can be settled without the list: the products also wait under Orders.
        withNetworkTimeout(api.shopOrders(orgId, locationId, 'open', signal)).catch(() => null),
      ]);
      if (
        !completeDay(data) ||
        data.date !== date ||
        !data.controlled ||
        data.scope !== (manager ? 'location' : 'own')
      )
        throw new Error();
      if (signal.aborted || tillRead?.signal.aborted || (view && view.date !== date))
        throw new Error('Stale day');
      loaded.current = true;
      // The till is counted only with "Count the cash" on.
      const count = view?.controlled === false ? undefined : view;
      if (submitted.current && count) {
        const matches = matchesClose(count.close, submitted.current);
        setSaved(matches);
        if (matches && count.close) {
          setClosedForm(closedTill(count.close));
          change(({ date, visits }) => ({ date, visits }));
        }
      }
      setDay(data);
      if (Array.isArray(orders?.orders))
        setWaitingFor(new Set(orders.orders.map((order) => order?.appointmentId)));
      setTill(count);
      if (initial && count) {
        if (count.close) setClosedForm(closedTill(count.close));
        // Somebody closed the till after these amounts were typed: the newer numbers win.
        const typed = restored.current?.till;
        if (typed && typed.closedAt !== count.close?.closedAt)
          change(({ date, visits }) => ({ date, visits }));
      }
      return data;
    },
    [api, date, locationId, orgId, manager, begin, beginTill, change],
  );
  const run = useCallback(
    async (
      write?: () => Promise<unknown>,
      options: {
        visitId?: string;
        initial?: boolean;
        finish?: boolean;
        close?: boolean;
        /** Settling for this specialist: the last marked client finishes their shift. */
        cover?: string;
      } = {},
    ) => {
      if (!active.current || pending.current) return;
      pending.current = true;
      setBusy(true);
      setFailure(undefined);
      let reading = !write;
      let visitId = options.visitId;
      try {
        if (write) await write();
        if (!active.current) return;
        if (!options.close) {
          reading = true;
          const fresh = await refresh(options.initial);
          const shift = fresh.staff.find((r) => r.id === options.cover);
          if (shift && !shift.missing && !shift.settled) {
            reading = false;
            // The payment went through: a refusal now is about the shift, not about the client.
            visitId = undefined;
            await api.settlement(orgId, locationId, date, shift);
            if (!active.current) return;
            reading = true;
            await refresh();
          }
        }
        if (options.finish) select(undefined);
      } catch (e) {
        const kind = settlementFailure(e, reading);
        setFailure({
          visitId,
          kind,
          message:
            kind === 'voucher'
              ? voucherRefusal(e, t) || t.checkout.invalidVoucher
              : errorText(e, t) || t.error.network,
        });
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [refresh, t, api, orgId, locationId, date],
  );
  useEffect(() => {
    void run(undefined, { initial: !loaded.current });
  }, [run, revision]);
  // A settled visit needs no draft, also when another person settled it.
  useEffect(() => {
    if (!day || !draft) return;
    const open = new Set(
      day.staff.flatMap((r) => (r.visits ?? []).filter((v) => !v.marked).map((v) => v.id)),
    );
    const visits = Object.entries(draft.visits);
    const left = visits.filter(([id]) => open.has(id));
    if (left.length < visits.length)
      change((current) => ({ ...current, visits: Object.fromEntries(left) }));
  }, [day, draft, change]);
  const row = selected
    ? day?.staff.find((r) => r.id === selected)
    : !manager && day?.staff.length === 1
      ? day.staff[0]
      : undefined;
  const error =
    failure && !row?.visits.some((v) => v.id === failure.visitId) ? failure.message : '';
  function back() {
    if (busy) return;
    if (selected) {
      select(undefined);
      clearFailure();
    } else onBack(!manager && !!day?.staff.length && day.staff.every((r) => r.settled));
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  });
  const waiting = useMemo(() => day?.staff.find((r) => !r.settled), [day]);
  const unlock = useCallback(
    (id: string) => run(() => api.changeReminder(orgId, locationId, date, id, 'unlock')),
    [run, api, orgId, locationId, date],
  );
  const cash = parseTillAmount(counted);
  // The register's total has the sales tax in it, which belongs to neither part.
  const taxGrosze = day?.salesTaxGrosze ?? 0;
  const parts = split && !taxGrosze;
  const fiscal = fiscalReport(total, parts, services, products);
  const finish = () => {
    if (row) void run(() => api.settlement(orgId, locationId, date, row), { finish: true });
  };
  const close = () =>
    run(
      async () => {
        if (!till || !fiscal || cash === null || waiting) return;
        const input = {
          cash,
          note: till.close?.note ?? null,
          checked: till.close?.nonCashChecked,
          fiscal,
        };
        submitted.current = input;
        const result = await api.closeTill(
          orgId,
          locationId,
          date,
          cash,
          input.note,
          input.checked,
          fiscal,
        );
        setTill(result);
        // Editing any amount or toggling the split invalidates the submitted draft.
        setSaved(submitted.current === input);
        if (submitted.current === input) {
          setClosedForm({ counted, total, split, services, products });
          change(({ date, visits }) => ({ date, visits }));
        }
      },
      { close: true },
    );
  function editTill(next: Partial<TillForm>) {
    submitted.current = null;
    setSaved(false);
    change((current) => ({
      ...current,
      till: {
        ...(current.till ?? { ...closedForm, closedAt: till?.close?.closedAt }),
        ...next,
      },
    }));
  }
  function amountField(label: string, text: string, set: (v: string) => void) {
    return (
      <Field
        t={t}
        label={label}
        value={text}
        set={(v) => {
          clearFailure();
          set(v);
        }}
        invalid={!!text && parseTillAmount(text) === null}
      />
    );
  }
  /** Matches, or how much is missing or extra. */
  function result(text: string, expected: number, matchLabel: string = w.difference) {
    const value = parseTillAmount(text);
    if (value === null) return null;
    const difference = value - expected;
    return (
      <Line
        warn={!!difference}
        label={!difference ? matchLabel : difference < 0 ? w.short : w.over}
        value={difference ? money(Math.abs(difference)) : w.matches}
      />
    );
  }
  function splitPart(label: string, text: string, set: (v: string) => void, expected: number) {
    return (
      <>
        {amountField(label, text, set)}
        {result(text, expected)}
      </>
    );
  }
  const people = (settled: boolean) =>
    day?.staff
      .filter((person) => person.settled === settled)
      .map((person) => (
        <ShiftCard
          key={person.id}
          person={person}
          t={t}
          money={money}
          manager={manager}
          owner={salon.role === 'owner'}
          busy={busy}
          stale={stale}
          select={select}
          unlock={unlock}
        />
      ));
  const heading =
    selected && row
      ? row.name + ' · ' + shortDate(date)
      : title(props, (day?.countCash ?? true) || !!till);
  return (
    <VisitActionLayout
      contentStyle={s.body}
      error={error ? <ErrorText>{error}</ErrorText> : null}
      action={
        row ? (
          <Button
            label={shiftLabel(row, locale, t)}
            disabled={row.missing > 0 || row.settled || stale}
            busy={busy}
            onPress={finish}
          />
        ) : till ? (
          <Button
            label={
              saved
                ? t.day.tillClosed
                : t.day.tillClose + (waiting ? ' · ' + fill(w.wait, { name: waiting.name }) : '')
            }
            busy={busy}
            disabled={!!waiting || !fiscal || cash === null || saved || stale}
            onPress={close}
          />
        ) : error ? (
          <Button label={t.day.refresh} onPress={() => run(undefined, { initial: true })} />
        ) : null
      }
    >
      <View style={s.row}>
        <Button kind="link" label={t.visit.back} onPress={back} disabled={busy} />
        <Button
          kind="link"
          label={t.day.refresh}
          onPress={() => run(undefined, { initial: !day })}
          disabled={busy}
        />
      </View>
      <Heading>{heading}</Heading>
      {!day && !error && <Text style={{ color: colors.text }}>{t.loading}</Text>}
      {day && !day.staff.length && <Text style={{ color: colors.text }}>{w.empty}</Text>}
      {row ? (
        <>
          <Text style={s.muted}>{row.missing ? w.mark : w.allMarked}</Text>
          {row.visits.map((v) => (
            <VisitPayment
              key={v.id + '-' + v.version}
              api={api}
              salon={salon}
              locale={locale}
              visit={v}
              t={t}
              money={money}
              busy={busy || stale}
              failure={failure?.visitId === v.id ? failure : undefined}
              clearFailure={() => {
                if (failure?.visitId === v.id) clearFailure();
              }}
              draft={draft?.visits[v.id]}
              edit={(typed) =>
                change((current) => {
                  const before = current.visits[v.id];
                  return {
                    ...current,
                    visits: {
                      ...current.visits,
                      [v.id]: {
                        ...before,
                        // A choice made for an older version of the visit is not carried over.
                        ...(before?.version === v.version
                          ? {}
                          : { method: undefined, payout: undefined, restMethod: undefined }),
                        ...typed,
                        version: v.version,
                      },
                    },
                  };
                })
              }
              note={day!.notes?.find((n) => n.visitId === v.id)?.note ?? ''}
              saveNote={async (note) => {
                await api.setPaymentNote(orgId, locationId, v.id, note);
                await run();
              }}
              pay={(method, checkout, note) =>
                run(
                  async () => {
                    let { version } = v;
                    if (!v.completed) {
                      // A refused voucher must not send "came" again with the old version.
                      version =
                        came.current.get(v.id) ??
                        (await api.setStatus(orgId, locationId, v.id, version, 'completed'))
                          .version;
                      came.current.set(v.id, version);
                    }
                    if (v.paid && method !== 'voucher')
                      await api.setPaid(
                        orgId,
                        locationId,
                        v.id,
                        version,
                        true,
                        method,
                        undefined,
                        note,
                      );
                    else await api.checkout(orgId, locationId, v.id, version, checkout, note);
                  },
                  { visitId: v.id, cover: manager ? row.id : undefined },
                )
              }
              toHand={
                waitingFor.has(v.id) && (
                  <ToHandSection
                    api={api}
                    t={t}
                    locale={locale}
                    salon={salon}
                    appointmentId={v.id}
                    visit={{
                      customer: v.customer ? ({ name: v.customer } as VisitCustomer) : null,
                      date,
                      time: v.time,
                      staff: { id: row.id, displayName: row.name },
                    }}
                    timeZone={props.timeZone}
                    canChange={!busy && !stale}
                    completed
                    prepare={async () => {
                      if (v.completed || came.current.has(v.id)) return;
                      const { version } = await api.setStatus(
                        orgId,
                        locationId,
                        v.id,
                        v.version,
                        'completed',
                      );
                      came.current.set(v.id, version);
                    }}
                    onHanded={() => void run()}
                  />
                )
              }
              noShow={() =>
                run(() => api.setStatus(orgId, locationId, v.id, v.version, 'no_show'), {
                  visitId: v.id,
                  cover: manager ? row.id : undefined,
                })
              }
            />
          ))}
          {!manager && row.visits.some((v) => v.completed && !v.marked) && (
            <Text style={s.muted}>{w.noShowHint}</Text>
          )}
          <ShiftTotals row={row} money={money} t={t} />
          <DayNotes notes={day!.notes?.filter((n) => n.staffId === row.id)} t={t} money={money} />
          {!manager && !row.missing && (
            <View style={s.note}>
              <Text style={s.muted}>{w.noCount}</Text>
            </View>
          )}
        </>
      ) : (
        day && (
          <>
            {!waiting && day.staff.length > 0 && <Text style={s.muted}>{w.allFinished}</Text>}
            {people(false)}
            {till && (
              <>
                <Card>
                  {amountField(w.counted, counted, (counted) => editTill({ counted }))}
                  <Line label={w.expected} value={money(till.expectedCashGrosze)} />
                  {!!till.salesTaxCashGrosze && (
                    <Text style={s.muted}>
                      {fill(salesTaxWords[locale].inCash, {
                        amount: money(till.salesTaxCashGrosze),
                      })}
                    </Text>
                  )}
                  {result(counted, till.expectedCashGrosze)}
                </Card>
                <Card>
                  {amountField(w.fiscal, total, (total) => editTill({ total }))}
                  <Line
                    label={w.app}
                    value={money(day.servicesGrosze + day.productsGrosze + taxGrosze)}
                  />
                  {taxGrosze > 0 && (
                    <Text style={s.muted}>
                      {fill(salesTaxWords[locale].inCash, { amount: money(taxGrosze) })}
                    </Text>
                  )}
                  {result(total, day.servicesGrosze + day.productsGrosze + taxGrosze, w.report)}
                  {!taxGrosze && (
                    <Button
                      label={w.split}
                      kind="link"
                      expanded={split}
                      onPress={() => editTill({ split: !split })}
                    />
                  )}
                  {parts && (
                    <>
                      {splitPart(
                        w.services,
                        services,
                        (services) => editTill({ services }),
                        day.servicesGrosze,
                      )}
                      {splitPart(
                        w.products,
                        products,
                        (products) => editTill({ products }),
                        day.productsGrosze,
                      )}
                      {parseTillAmount(total) !== null &&
                        parseTillAmount(services) !== null &&
                        parseTillAmount(products) !== null &&
                        !fiscal && <ErrorText>{w.mismatch}</ErrorText>}
                    </>
                  )}
                  {till.close && (
                    <Text style={s.muted}>
                      {t.day.tillClosed} · {till.close.closedByName}
                    </Text>
                  )}
                </Card>
              </>
            )}
            {people(true)}
            <DayExtras day={day} t={t} money={money} />
          </>
        )
      )}
    </VisitActionLayout>
  );
}

const s = themedStyles(() => ({
  body: { padding: 16, gap: 12, flexGrow: 1 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  bold: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  label: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
  warn: { color: colors.danger, fontWeight: '600' },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 6 },
  method: {
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  choice: {
    maxWidth: '100%',
    textAlign: 'center',
    fontWeight: '600',
    color: colors.ink,
    fontSize: 14,
  },
  light: { color: colors.onAccent },
  active: { backgroundColor: colors.accent, borderColor: colors.accent },
  missing: { borderColor: colors.danger, borderStyle: 'dashed' },
  input: {
    fontSize: 16,
    padding: 10,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    color: colors.ink,
  },
  note: { padding: 12, borderRadius: 12, backgroundColor: colors.soft },
}));
