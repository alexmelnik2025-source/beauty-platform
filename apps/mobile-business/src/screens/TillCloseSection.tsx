import { clockOptions, plainLocale } from '../american';
import { DayCloseButton } from './DaySummaryScreen';
import { currencySign } from '../money';
import { FormView, FormButton } from '../FormScrollView';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import {
  useCallback,
  useContext,
  useSyncExternalStore,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type FiscalReport,
  type Locale,
  type TillCheck,
  type TillClose,
} from '../api';
import { readTimeout, screenRead } from '../network';
import { dayTitle, formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  cashInput,
  changedSinceClose,
  expectedParts,
  movementReady,
  movementKey,
  saveTillCount,
  movementAppeared,
  type PendingMovement,
  otherPaymentsLine,
  requireTillReport,
  tillDifference,
} from '../tillClose';
import { BusinessNetworkContext, Button, colors, Disclosure, ErrorText, Pressable } from '../ui';
import { salesTaxWords } from './salesTaxWords';
import { TillCheckSection } from './TillCheckSection';
import { isTillAmount, parseTerminalAmount, parseTillAmount } from '../tillCheck';
import type { SalonChoice } from './SalonsScreen';
import { usCardWords } from '../usGiftCards';
import { printedCode } from '../vouchers';
import { themedStyles } from '../theme';

// Keep the timed-out signal alive for the shared retry banner until the next
// attempt or unmount. Racing the request also covers transports that ignore abort.
export async function dayRead<T>(signal: AbortSignal, request: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        cancel = () => reject(new Error('Day changed'));
        if (signal.aborted) return cancel();
        signal.addEventListener('abort', cancel);
        timer = setTimeout(() => reject(readTimeout(signal)), 15_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

export function useDayRead() {
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  return useCallback((retry: () => void) => {
    current.current?.abort();
    current.current = screenRead(retry);
    return current.current;
  }, []);
}

export type CloseInput = {
  cash: number;
  note: string | null;
  checked?: boolean;
  fiscal?: FiscalReport;
};
export function matchesClose(
  close: TillClose['close'],
  { cash, note, checked, fiscal }: CloseInput,
) {
  return (
    close?.countedCashGrosze === cash &&
    close.note === note &&
    (checked === undefined || close.nonCashChecked === checked) &&
    (!fiscal ||
      (close.fiscal?.totalGrosze === fiscal.totalGrosze &&
        close.fiscal.servicesGrosze === fiscal.servicesGrosze &&
        close.fiscal.productsGrosze === fiscal.productsGrosze))
  );
}

const noSubscription = () => () => {};

type WriteReport = (request: () => Promise<TillClose>, onSaved?: () => void) => Promise<void>;

/** Keep the last successful report while refreshing the same salon and date. */
function TillReport(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  date: string;
  reloads: number;
  onSaved?: (close: TillClose) => void;
  showError?: boolean;
  children: (view: TillClose, write: WriteReport, busy: boolean, reload: () => void) => ReactNode;
}) {
  const { api, t, salon, date, reloads } = props;
  const [view, setView] = useState<TillClose | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const network = useContext(BusinessNetworkContext);
  const notice = useSyncExternalStore(network?.subscribe ?? noSubscription, () =>
    network?.snapshot(),
  );
  const [loading, setLoading] = useState(true);
  const retry = loading ? notice?.retry : undefined;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const latest = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = screenRead(reload);
    latest.current = controller;
    setError('');
    setLoading(true);
    const { signal } = controller;
    dayRead(signal, api.tillClose(salon.orgId, salon.locationId, date, signal))
      .then((next) => requireTillReport(next, date))
      .then(
        (next) => {
          if (!signal.aborted) {
            setLoading(false);
            setView(next);
          }
        },
        (e: unknown) => {
          if (signal.aborted) return;
          setLoading(false);
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            setView(null);
          } else {
            setError(errorText(e, t) || t.error.network);
          }
        },
      );
    return () => {
      controller.abort();
    };
  }, [api, salon.orgId, salon.locationId, date, reloads, attempt, t, reload]);

  async function write(request: () => Promise<TillClose>, onSaved?: () => void) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const next = await request();
      if (!mounted.current) return;
      requireTillReport(next, date);
      setLoading(false);
      // A slower refresh must not undo a saved count or movement.
      latest.current?.abort();
      setError('');
      setView(next);
      props.onSaved?.(next);
      onSaved?.();
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {(error || retry) && props.showError ? (
        <View style={styles.box}>
          <ErrorText>{error || t.error.network}</ErrorText>
          <Button
            kind="link"
            label={t.day.refresh}
            a11yLabel={`${t.day.refresh}: ${t.day.tillClose}`}
            onPress={retry ?? (() => setAttempt((n) => n + 1))}
          />
        </View>
      ) : null}
      {view?.date === date ? props.children(view, write, busy, reload) : null}
    </>
  );
}

function reportKey(salon: SalonChoice, date: string) {
  return `${salon.orgId}/${salon.locationId}/${date}`;
}

/**
 * Task 232: "Zamknij kasę" under "Kasa dnia" — the owner or a manager types the cash counted in
 * the till; the app puts it beside what the day's cash visits brought and says what is missing
 * or extra. Counting again replaces it. The server lets only owners and managers in, so the day
 * screen shows it only for the whole salon's till.
 * Task 236: "Wpłata / wypłata" under "Więcej" — cash put in or taken out with the reason; the till
 * should then hold the cash visits plus what was put in minus what was taken out.
 */
export function TillCloseSection(props: {
  onSaved?: (close: TillClose) => void;
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  date: string;
  timeZone: string;
  /** Changes whenever the day is reloaded, so a later cash payment shows at once. */
  reloads: number;
}) {
  return (
    <TillReport {...props} key={reportKey(props.salon, props.date)} showError>
      {(view, write, busy, reload) => (
        <View style={styles.box}>
          <Disclosure label={props.t.navigation.more}>
            <TillMovements reload={reload} {...props} view={view} write={write} busy={busy} />
          </Disclosure>
          <OtherPayments {...props} view={view} write={write} busy={busy} />
          {!view.controlled && (
            <TillCount reload={reload} {...props} view={view} write={write} busy={busy} />
          )}
        </View>
      )}
    </TillReport>
  );
}

/**
 * Task 239: "Kasa nie została zamknięta" — on today's screen the owner or a manager sees when the
 * till of the latest earlier day with cash was not counted; a tap opens that day to close it.
 * The server answers only owners and managers; for anyone else nothing is shown.
 */
export function TillReminder(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  today: string;
  reloads: number;
  onOpen: (date: string) => void;
}) {
  const { salon, today, t } = props;
  return (
    <TillReport {...props} key={reportKey(salon, today)} date={today}>
      {({ unclosedDay, controlled }) =>
        unclosedDay && controlled !== false ? (
          <View style={styles.reminder} testID="till-reminder">
            <Text
              role="status"
              style={[styles.diff, { flexGrow: 1, flexShrink: 1, flexBasis: 120 }]}
            >
              {fill(t.day.tillUnclosed, { day: dayTitle(unclosedDay, props.locale) })}
            </Text>
            <Button
              kind="link"
              compact
              label={t.day.tillUnclosedOpen}
              onPress={() => props.onOpen(unclosedDay)}
            />
          </View>
        ) : null
      }
    </TillReport>
  );
}

type PartProps = Parameters<typeof TillCloseSection>[0] & {
  view: TillClose;
  write: WriteReport;
  busy: boolean;
};

/**
 * "Powinno być w kasie: …" with cash put in or taken out (task 236) or vouchers sold for cash, else
 * the cash visits; tasks 546–547: vouchers sold for cash and visits paid with vouchers.
 */
function ExpectedText({ view, t, locale }: PartProps) {
  const money = (hundredths: number) => formatPrice(hundredths, view.currency, locale);
  const parts = expectedParts(view);
  return (
    <>
      <Text style={styles.muted}>
        {parts.kind === 'visits'
          ? fill(t.day.tillExpected, { sum: money(parts.visits) })
          : fill(t.day.tillShouldBe, {
              sum: money(parts.total),
              visits: money(parts.visits),
              in: money(parts.cashIn),
              out: money(parts.cashOut),
            })}
      </Text>
      {view.vouchersCashGrosze > 0 ? (
        <Text style={styles.muted}>
          {fill(t.day.tillVouchersSold, { sum: money(view.vouchersCashGrosze) })}
        </Text>
      ) : null}
      {view.visitsProductsGrosze > 0 ? (
        <Text style={styles.muted}>
          {fill(t.day.tillVisitsProducts, { sum: money(view.visitsProductsGrosze) })}
        </Text>
      ) : null}
      {view.salesTaxCashGrosze ? (
        <Text style={styles.muted}>
          {fill(salesTaxWords[locale].inCash, { amount: money(view.salesTaxCashGrosze) })}
        </Text>
      ) : null}
      {view.visitsVoucherGrosze > 0 ? (
        <Text style={styles.muted}>
          {fill(t.day.tillVisitsVouchers, { sum: money(view.visitsVoucherGrosze) })}
        </Text>
      ) : null}
    </>
  );
}

/**
 * Task 552: what the day brought not in cash — card, BLIK, transfer, other — to check with the
 * card terminal and the bank account at the end of the day.
 */
function OtherPayments({ view, t, locale }: PartProps) {
  const line = otherPaymentsLine(view, t, (hundredths) =>
    formatPrice(hundredths, view.currency, locale),
  );
  const bonuses = view.bonusesGrosze
    ? `${t.visit.paymentMethods.bonusy} ${formatPrice(view.bonusesGrosze, view.currency, locale)}`
    : null;
  if (!line && !bonuses) return null;
  return (
    <Text style={styles.muted} testID="till-other">
      {[line, bonuses].filter(Boolean).join(' · ')}
    </Text>
  );
}

/**
 * Task 236: "Wpłata / wypłata" — cash put into or taken out of the till with the reason, the
 * day's list and "Usuń" for a mistake.
 */
function TillMovements(props: PartProps & { reload: () => void }) {
  const { api, t, salon, view, write, busy } = props;
  const d = t.day;
  const date = view.date;
  const [open, setOpen] = useFormDraft(`tillMovement.${date}.open`, false);
  const [kind, setKind] = useFormDraft<'in' | 'out'>(`tillMovement.${date}.kind`, 'out');
  const [amount, setAmount] = useFormDraft(`tillMovement.${date}.amount`, '');
  const [note, setNote] = useFormDraft(`tillMovement.${date}.note`, '');
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);

  const money = (hundredths: number) => formatPrice(hundredths, view.currency, props.locale);
  const parsed = parseTillAmount(amount);
  const ready = movementReady(parsed, note);

  const [pending, setPending] = useFormDraft<PendingMovement | null>(
    `tillMovement.${date}.pending`,
    null,
  );
  // Allocate on opening, so even a snapshot taken before the POST has the key.
  const [key, setKey] = useFormDraft(`tillMovement.${date}.key`, '');
  const retry =
    pending &&
    pending.kind === kind &&
    pending.amountGrosze === parsed &&
    pending.note === note.trim();
  const [removeError, setRemoveError] = useState<{ id: string; text: string } | null>(null);
  const begin = useDayRead();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const remove = async (id: string) => {
    setRemoveError(null);
    try {
      await write(() => api.removeTillMovement(salon.orgId, salon.locationId, id));
    } catch (e) {
      setRemoveError({ id, text: errorText(e, t) || t.error.network });
    }
  };

  const save = async () => {
    setAttempted(true);
    if (!ready || parsed === null) return;
    setError('');
    const movement = { kind, amountGrosze: parsed, note: note.trim() };
    try {
      await write(
        async () => {
          let before = view;
          if (pending && retry) {
            const { signal } = begin(props.reload);
            before = await dayRead(
              signal,
              api.tillClose(salon.orgId, salon.locationId, date, signal),
            );
            requireTillReport(before, date);
            if (!active.current) throw new Error('Stale till');
            if (movementAppeared(before.movements, pending)) return before;
          }
          // Persist before sending so leaving the day cannot lose an uncertain write.
          const requestKey = key && (!pending || retry) ? key : movementKey();
          setKey(requestKey);
          setPending({ ...movement, ids: before.movements.map((row) => row.id) });
          return api.addTillMovement(
            salon.orgId,
            salon.locationId,
            { date, ...movement },
            requestKey,
          );
        },
        () => {
          setPending(null);
          setOpen(false);
        },
      );
    } catch (e) {
      // A rejected retry (e.g. 429) says nothing about an earlier interrupted POST.
      // Keep the key until the user changes the movement or starts a new one.
      setError(errorText(e, t) || t.error.network);
    }
  };

  const start = () => {
    setPending(null);
    setKey(movementKey());
    setKind('out');
    setAmount('');
    setNote('');
    setError('');
    setAttempted(false);
    setOpen(true);
  };

  const rowText = (m: TillClose['movements'][number]) =>
    m.tipAppointmentId
      ? (m.kind === 'out' ? t.checkout.paidTips : t.checkout.tipReturned) +
        ': ' +
        m.tipStaffName +
        ' ' +
        money(m.amountGrosze)
      : m.voucherCode
        ? `${usCardWords[props.locale][m.kind === 'out' ? 'paidOut' : 'returned']}: ${printedCode(m.voucherCode)} · ${money(m.amountGrosze)}`
        : `${fill(m.kind === 'in' ? d.tillMoveInRow : d.tillMoveOutRow, { sum: money(m.amountGrosze) })} · ${m.voucherRefund ? d.voucher + ' · ' + t.vouchers.statusCancelled : m.note}`;

  return (
    <View style={styles.box}>
      {view.movements.length > 0 ? (
        <View testID="till-moves" accessibilityLabel={d.tillMoves}>
          {view.movements.map((m) => (
            <View key={m.id} style={styles.row}>
              <Text style={styles.label}>{rowText(m)}</Text>
              <Text style={styles.muted}>
                {fill(d.tillClosedBy, {
                  name: m.createdByName,
                  time: new Date(m.createdAt).toLocaleTimeString(plainLocale(props.locale), {
                    timeZone: props.timeZone,
                    ...clockOptions(props.locale),
                  }),
                })}
              </Text>
              {!m.tipAppointmentId && !m.voucherCode && !m.voucherRefund && (
                <Button
                  kind="link"
                  label={d.tillMoveRemove}
                  a11yLabel={fill(d.tillMoveRemoveLabel, { what: rowText(m) })}
                  disabled={busy}
                  onPress={() => void remove(m.id)}
                />
              )}
              {removeError?.id === m.id ? <ErrorText>{removeError.text}</ErrorText> : null}
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.muted}>{d.tillMoves} (0)</Text>
      )}
      {open ? (
        <FormView style={styles.box} testID="till-move-form">
          <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={d.tillMove}>
            {(['out', 'in'] as const).map((k) => (
              <Pressable
                accessibilityLabel={k === 'in' ? d.tillMoveIn : d.tillMoveOut}
                key={k}
                accessibilityRole="radio"
                accessibilityState={{ checked: kind === k, disabled: busy }}
                disabled={busy}
                aria-checked={kind === k}
                onPress={() => setKind(k)}
                style={[styles.chip, kind === k && styles.chipOn]}
              >
                <Text style={[styles.chipText, kind === k && styles.chipTextOn]}>
                  {k === 'in' ? d.tillMoveIn : d.tillMoveOut}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>
            {fill(d.tillMoveAmount, { currency: currencySign(view.currency) })}
          </Text>
          <FormField
            error={
              (attempted || amount.trim()) && (parsed === null || parsed === 0)
                ? d.tillInvalid
                : undefined
            }
            accessibilityLabel={fill(d.tillMoveAmount, { currency: currencySign(view.currency) })}
            placeholder="0"
            keyboardType="decimal-pad"
            editable={!busy}
            value={amount}
            onChangeText={setAmount}
            style={styles.input}
          />
          <Text style={styles.label}>{d.tillMoveNote}</Text>
          <FormField
            error={attempted && !note.trim() ? d.tillMoveReasonRequired : undefined}
            accessibilityLabel={d.tillMoveNote}
            placeholder={d.tillMoveHint}
            maxLength={200}
            editable={!busy}
            value={note}
            onChangeText={setNote}
            style={styles.input}
          />
          {error || (retry && !busy) ? <ErrorText>{error || t.error.network}</ErrorText> : null}
          <View style={styles.row}>
            <FormButton label={d.tillSave} busy={busy} onPress={save} />
            <Button
              kind="link"
              label={d.tillCancel}
              disabled={busy}
              onPress={() => {
                setError('');
                setOpen(false);
              }}
            />
          </View>
        </FormView>
      ) : (
        <>
          <View style={styles.row}>
            <Button kind="secondary" label={d.tillMove} disabled={busy} onPress={start} />
          </View>
        </>
      )}
    </View>
  );
}

/** Task 232: "Zamknij kasę" / the closed till / "Policz ponownie". */
function TillCount(props: PartProps & { reload: () => void }) {
  const { api, t, salon, view, write, busy } = props;
  const d = t.day;
  const date = view.date;
  const [open, setOpen] = useFormDraft(`tillClose.${date}.open`, false);
  const [amount, setAmount] = useFormDraft(`tillClose.${date}.amount`, '');
  const [note, setNote] = useFormDraft(`tillClose.${date}.note`, '');
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);

  const money = (hundredths: number) => formatPrice(hundredths, view.currency, props.locale);
  const parsed = parseTillAmount(amount);
  const close = view.close;
  // A background refresh or a restart must not silently rebase a count in progress.
  const [version, setVersion] = useFormDraft<string | null>(`tillClose.${date}.version`, null);
  const [conflict, setConflict] = useFormDraft(`tillClose.${date}.conflict`, false);
  const closedBy =
    close &&
    fill(d.tillClosedBy, {
      name: close.closedByName,
      time: new Date(close.closedAt).toLocaleTimeString(plainLocale(props.locale), {
        timeZone: props.timeZone,
        ...clockOptions(props.locale),
      }),
    });
  // Task 554: "Sprawdzono z terminalem i kontem" only when the day brought something not in cash.
  const nonCash = view.otherPayments.length > 0;
  const [checked, setChecked] = useFormDraft(`tillClose.${date}.checked`, false);

  const [check, setCheck] = useState<TillCheck | null>(null);
  const [cardDraft, setCardDraft] = useFormDraft<string | null>(`tillClose.${date}.terminal`, null);
  const [cardError, setCardError] = useState('');
  const beginClose = useDayRead();
  const [checkAttempt, retryCheck] = useState(0);
  const [uncertain, setUncertain] = useFormDraft(`tillClose.${date}.uncertain`, false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const terminalCount = check?.card?.countedGrosze;
  const counted = isTillAmount(terminalCount) ? terminalCount : null;
  const showCard = view.otherPayments.some((p) => p.method === 'card') || counted != null;
  const cardText = cardDraft ?? (counted == null ? '' : cashInput(counted));
  const cardAmount = parseTerminalAmount(cardText);

  useEffect(() => {
    if (!close && !open) return;
    let active = true;
    const controller = screenRead(() => retryCheck((n) => n + 1));
    const { signal } = controller;
    dayRead(signal, api.tillCheck(salon.orgId, salon.locationId, date, signal)).then(
      (next) => {
        if (active) setCheck(next?.date === date ? next : null);
      },
      () => {
        if (active) setCheck(null);
      },
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [api, salon.orgId, salon.locationId, date, close, open, props.reloads, checkAttempt]);

  const start = () => {
    setVersion(close?.closedAt ?? null);
    setConflict(false);
    setUncertain(false);
    setAmount(close ? cashInput(close.countedCashGrosze) : '');
    setCardDraft(null);
    setCardError('');
    setNote(close?.note ?? '');
    setChecked(close?.nonCashChecked ?? false);
    setError('');
    setAttempted(false);
    setOpen(true);
  };

  const save = async () => {
    setAttempted(true);
    setCardError('');
    if (parsed === null || (showCard && cardAmount === undefined)) return;
    let reportError = setError;
    let terminalSaved = false;
    setError('');
    try {
      await write(
        async () => {
          if (
            showCard &&
            cardDraft !== null &&
            cardAmount !== undefined &&
            cardAmount !== counted
          ) {
            reportError = setCardError;
            const saved = await api.setTillCheckCard(
              salon.orgId,
              salon.locationId,
              date,
              cardAmount,
            );
            if (!active.current || saved?.date !== date || saved.card?.countedGrosze !== cardAmount)
              throw new Error('Unconfirmed terminal count');
            setCheck(saved);
            terminalSaved = true;
            reportError = setError;
          }
          const input = {
            cash: parsed,
            note: note.trim() || null,
            checked: nonCash ? checked : undefined,
          };
          if (uncertain) {
            const { signal } = beginClose(props.reload);
            const fresh = await dayRead(
              signal,
              api.tillClose(salon.orgId, salon.locationId, date, signal),
            );
            requireTillReport(fresh, date);
            if (signal.aborted || !active.current) throw new Error('Stale till');
            // Recounting the same cash can update the expected total. The old
            // version still matches the input even when the PUT never arrived.
            if (fresh.close?.closedAt !== version && matchesClose(fresh.close, input)) return fresh;
          }
          const expectedClosedAt = conflict && close ? close.closedAt : version;
          setVersion(expectedClosedAt);
          setConflict(false);
          setUncertain(true);
          const saved = await saveTillCount(api, salon, {
            date,
            countedCashGrosze: input.cash,
            note: input.note,
            nonCashChecked: input.checked,
            expectedClosedAt,
          });
          if (!matchesClose(saved?.close, input) || saved.close?.closedAt === expectedClosedAt)
            throw new Error('Unconfirmed till count');
          return saved;
        },
        () => {
          setUncertain(false);
          setOpen(false);
        },
      );
    } catch (e) {
      if (!active.current) return;
      const stale =
        reportError === setError &&
        e instanceof ApiError &&
        e.status === 409 &&
        e.code === 'VERSION_CONFLICT';
      if (stale) {
        setUncertain(false);
        setConflict(true);
        props.reload();
      }
      const message = stale ? d.tillClosed : errorText(e, t) || t.error.network;
      reportError(
        terminalSaved
          ? `${t.tillCheck.card} — ${t.touch.saved}\n${d.tillClose}: ${message}`
          : message,
      );
    }
  };

  if (open) {
    return (
      <FormView style={styles.box} testID="till-close-form">
        <ExpectedText {...props} />
        <Text style={styles.label}>
          {fill(d.tillCounted, { currency: currencySign(view.currency) })}
        </Text>
        <FormField
          error={(attempted || amount.trim()) && parsed === null ? d.tillInvalid : undefined}
          accessibilityLabel={fill(d.tillCounted, { currency: currencySign(view.currency) })}
          placeholder="0"
          keyboardType="decimal-pad"
          editable={!busy}
          value={amount}
          onChangeText={setAmount}
          style={styles.input}
        />
        <Text style={styles.label}>{d.tillNote}</Text>
        <FormField
          accessibilityLabel={d.tillNote}
          maxLength={500}
          editable={!busy}
          value={note}
          onChangeText={setNote}
          style={styles.input}
        />
        {showCard ? (
          <View style={styles.box}>
            <Text style={styles.label}>
              {t.tillCheck.card} ({currencySign(view.currency)})
            </Text>
            <FormField
              accessibilityLabel={`${t.tillCheck.card} (${currencySign(view.currency)})`}
              keyboardType="decimal-pad"
              placeholder="0"
              editable={!busy}
              value={cardText}
              onChangeText={(text) => {
                setCardDraft(text);
                setCardError('');
              }}
              error={cardAmount === undefined ? d.tillInvalid : cardError || undefined}
              style={styles.input}
            />
          </View>
        ) : null}
        {nonCash ? (
          <Pressable
            role="checkbox"
            aria-checked={checked}
            accessibilityLabel={d.tillNonCashChecked}
            accessibilityState={{ checked, disabled: busy }}
            disabled={busy}
            onPress={() => setChecked(!checked)}
            style={styles.check}
            testID="till-noncash-check"
          >
            <Text style={[styles.checkBox, checked && styles.checkBoxOn]}>
              {checked ? '✓' : ''}
            </Text>
            <Text style={styles.checkLabel}>{d.tillNonCashChecked}</Text>
          </Pressable>
        ) : null}
        {conflict ? (
          <ErrorText>
            {[error || d.tillClosed, close?.closedAt !== version && closedBy]
              .filter(Boolean)
              .join(' · ')}
          </ErrorText>
        ) : error ? (
          <ErrorText>{error}</ErrorText>
        ) : null}
        <View style={styles.row}>
          <FormButton label={d.tillSave} busy={busy} onPress={save} />
          <Button kind="link" label={d.tillCancel} disabled={busy} onPress={() => setOpen(false)} />
        </View>
      </FormView>
    );
  }

  if (!close) return <DayCloseButton label={d.tillClose} disabled={busy} onPress={start} />;

  const diff = tillDifference(close);
  return (
    <View style={styles.box} testID="till-closed">
      <Text role="status" accessibilityLiveRegion="polite" style={styles.title}>
        {d.tillClosed}:{' '}
        {fill(d.tillCountedOf, {
          counted: money(close.countedCashGrosze),
          expected: money(close.expectedCashGrosze),
        })}
      </Text>
      <Text style={[styles.diff, diff.kind === 'missing' && styles.missing]} testID="till-diff">
        {diff.kind === 'matches'
          ? d.tillMatches
          : fill(diff.kind === 'missing' ? d.tillMissing : d.tillSurplus, {
              sum: money(diff.grosze),
            })}
      </Text>
      {check ? <TillCheckSection check={check} t={t} locale={props.locale} /> : null}
      {close.note ? <Text style={styles.muted}>{close.note}</Text> : null}
      {close.nonCashChecked ? (
        <Text style={styles.muted} testID="till-noncash-checked">
          ✓ {d.tillNonCashCheckedDone}
        </Text>
      ) : null}
      <Text style={styles.muted}>{closedBy}</Text>
      {changedSinceClose(view) ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.changed}>
          {fill(d.tillChanged, { sum: money(view.expectedCashGrosze) })}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Button label={d.tillRecount} disabled={busy} onPress={start} />
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  box: { gap: 6, paddingTop: 8 },
  check: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  checkBox: {
    flexShrink: 0,
    minWidth: 24,
    minHeight: 24,
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 4,
    textAlign: 'center',
    textAlignVertical: 'center',
    color: colors.onAccent,
  },
  checkBoxOn: { backgroundColor: colors.accent },
  checkLabel: { color: colors.ink, fontSize: 15, flexShrink: 1 },
  reminder: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.ink,
    borderRadius: 8,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: colors.ink },
  diff: { fontSize: 15, color: colors.ink },
  missing: { fontWeight: '700', textDecorationLine: 'underline' },
  label: { fontSize: 14, color: colors.ink, maxWidth: '100%' },
  changed: { fontSize: 14, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted, maxWidth: '100%' },
  chip: {
    maxWidth: '100%',
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.ink, fontSize: 14 },
  chipTextOn: { color: colors.onAccent, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
    minWidth: 140,
  },
}));
