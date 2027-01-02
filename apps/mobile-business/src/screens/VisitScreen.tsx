import { clockText } from '../american';
import { VisitInvib } from './InvibWork';
import { LastVisit } from './LastVisit';
import { FinishVisit } from './FinishVisit';
import { finishWords } from './finishWords';
import { MoveUndo, restoreMove, useMoveUndo } from '../MoveUndo';
import { serverNow } from '../serverClock';
import { PaymentNote } from './PaymentNote';
import { VisitCheckout } from './VisitCheckout';
import { currencySign } from '../money';
import { CANCEL_WINDOW_MS, cancelRequiresOwner } from '../visitCancelRule';
import { visitPrimaryAction, visitBadge } from './visitPrimaryAction';
import { VisitActionLayout } from './VisitActionLayout';
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { RebookOfferSection } from './RebookOfferSection';
import { invalidateSaleStock, ProductSalesSection } from './ProductSalesSection';
import { taxLines } from './taxLines';
import { invalidateVisitReservations, ToHandSection } from './ToHandSection';
import { invalidateVisitVoucherPayments, VisitVoucherSection } from './VisitVoucherSection';
import { CardLine, VisitClientCard, VisitCorrectionDialog } from './VisitCards';
import { readVisitDue, settleVisit, VisitAmountChanged, visitMoney, visitTax } from '../checkout';
import {
  AppState,
  BackHandler,
  Image,
  Linking,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import {
  ApiError,
  type AppointmentDetail,
  type BusinessApi,
  type Locale,
  type VisitPhotoList,
} from '../api';
import { addDays, dayTitle, timeIn, todayIn, visitTimeRange } from '../day';
import { errorText } from '../errors';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { voucherRefusal } from '../vouchers';
import {
  cancelReason,
  createProblem,
  freeTimes,
  mayBookAgain,
  mayMoveOrCancel,
  presetFromVisit,
} from '../newVisit';
import { wishLines } from '../wishes';
import { promoLine } from '../promoCodes';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { boughtBefore } from '../counterSale';
import { saleStyles } from './CounterProductList';
import { CounterSaleScreen, SaleLine } from './CounterSaleScreen';
import { counterSaleWords } from './counterSaleWords';
import { MergeCards } from './MergeCards';
import { ClientScreen } from './ClientScreen';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import { PendingVisitWrites, VisitCouponsSection } from './VisitCouponsSection';
import { mayUseCoupons } from '../visitCoupons';
import type { PaymentMethod } from '../payment';
import { bonusErrorText } from '../clientBonus';
import { parseTip, tipInput } from '../tip';
import type { NewVisitPreset } from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

/**
 * One visit: time, client (contacts only with the permission — the server leaves them out),
 * service, specialist, price, note; "came / did not come" and "paid" as in the web calendar.
 */
type VisitProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  id: string;
  timeZone: string;
  canChange: boolean;
  /** A colleague's visit: who, when and for what — nothing else is asked from the server. */
  lookOnly?: boolean;
  /** The specialist who is signed in: they sell products to the clients of their own visits. */
  ownStaffId?: string | null;
  onBack: () => void;
  onChanged: () => void;
  /** Task 223: "Umów ponownie" — absent when this person may not add visits. */
  onBookAgain?: (preset: NewVisitPreset) => void;
  /** Visits settled one after another: opens at the checkout; called once the visit is closed. */
  onSettled?: () => void;
};

export function VisitScreen(props: VisitProps) {
  const { orgId, locationId, role } = props.salon;
  const draftKey = `visit.${JSON.stringify([orgId, locationId, role, props.id])}`;
  return <VisitCard key={draftKey} {...props} draftKey={draftKey} />;
}

type VisitAction =
  | 'arrival'
  | 'settle'
  | 'approve'
  | 'status'
  | 'payment'
  | 'noShowsPaid'
  | 'tip'
  | 'move'
  | 'cancel';
type MoveDraft = { date: string; start: string | null };
type PendingAction = VisitAction | 'refresh' | null;

const pendingVisitWrites = new PendingVisitWrites();

function isDraftSave(action: PendingAction) {
  return action === 'move' || action === 'cancel';
}

/** Refresh the open card at the start, including dates beyond the native timer limit. */
export function atVisitStart(start: number, refresh: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    const remaining = start - serverNow();
    if (remaining <= 0) refresh();
    else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
  }
  schedule();
  return () => clearTimeout(timer);
}

function usableVisit(detail: AppointmentDetail, id: string, locationId: string) {
  return (
    detail?.id === id &&
    (detail.locationId === undefined || detail.locationId === locationId) &&
    Number.isInteger(detail.version) &&
    ['held', 'confirmed', 'cancelled', 'expired', 'completed', 'no_show'].includes(detail.status) &&
    typeof detail.service?.id === 'string' &&
    typeof detail.service.name === 'string' &&
    typeof detail.time === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(detail.date) &&
    Number.isFinite(Date.parse(detail.date)) &&
    Number.isFinite(Date.parse(detail.start)) &&
    Number.isFinite(Date.parse(detail.end)) &&
    detail.priceGrosze !== undefined
  );
}

function VisitCard(props: VisitProps & { draftKey: string }) {
  const { api, t, salon, id, onBack, draftKey } = props;
  // As it was opened: a refresh of the calendar must not start reads the server refuses.
  const [lookOnly] = useState(!!props.lookOnly);
  const [visit, setVisit] = useState<AppointmentDetail | null>(null);
  /** Task 80b: the client's example photos ("Pokaż, co chcesz"). */
  const [photos, setPhotos] = useState<VisitPhotoList | null>(null);
  const [photoFailure, setPhotoFailure] = useState<{ cause: unknown } | null>(null);
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const [actionError, setActionError] = useState<{
    action: VisitAction;
    message: string;
    voucher?: boolean;
  } | null>(null);
  const locked = useRef<PendingAction>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const busy = pendingAction !== null;
  const savingDraft = isDraftSave(pendingAction);
  // Task Q3 (screen D): a product handed over is a new sale — "Produkty" reloads.
  const [usedProductsCard, setUsedProductsCard] = useState<ReactNode>(null);
  const [billSales, setBillSales] = useState<ReactNode>(null);
  const [salesBusy, setSalesBusy] = useState(false);
  const [reservationKey, setReservationKey] = useState(0);
  const refreshReservations = useCallback(() => {
    invalidateVisitReservations(salon);
    setReservationKey((key) => key + 1);
  }, [salon]);
  const [salesKey, setSalesKey] = useState(0);
  const [soldTotal, setSoldTotal] = useState<number>();
  /** The reading of the sales that `soldTotal` comes from; an older one is not the bill any more. */
  const [totalKey, setTotalKey] = useState<number>();
  const changeTotal = useCallback(
    (total: number) => {
      setSoldTotal(total);
      setTotalKey(salesKey);
    },
    [salesKey],
  );
  const [voucherTotal, setVoucherTotal] = useState<number>();
  /** The sums on the screen are old: read the products and vouchers again. */
  const refreshSums = useCallback(() => {
    invalidateSaleStock(salon, true);
    invalidateVisitVoucherPayments(salon);
    setSoldTotal(undefined);
    setVoucherTotal(undefined);
    setSalesKey((key) => key + 1);
  }, [salon]);
  const productsGrosze = soldTotal ?? visit?.productsGrosze;
  const [checkout, setCheckout] = useState(!!props.onSettled);
  /** N10: photos, a note and the products used, offered once the visit is paid. */
  const [finishing, setFinishing] = useState(false);
  const [clientOpen, setClientOpen] = useState(false);
  const [selling, setSelling] = useState(false);
  const [bought, setBought] = useState<ReturnType<typeof boughtBefore>>([]);
  /** "Zmień": the rare corrections of a visit that took place. */
  const [correcting, setCorrecting] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const shownEditor = useRef<'move' | 'cancel' | null>(null);
  /** Task 229: the tip field, as typed. */
  const [tipText, setTipText, clearTip] = useFormDraft<string | null>(`${draftKey}.tip`, null);
  // Move / cancel (task 17b).
  const [editor, setEditor] = useState<'move' | 'cancel' | null>(null);
  const [, refreshClock] = useState(0);
  const now = serverNow();
  const start = visit?.status === 'confirmed' ? Date.parse(visit.start) : NaN;
  const end = visit?.status === 'confirmed' ? Date.parse(visit.end) : NaN;
  const inProgress = start <= now && now < end;
  const editableConfirmed = props.canChange && visit?.status === 'confirmed';
  const cancelDeadline =
    editableConfirmed && salon.role !== 'owner' ? start + CANCEL_WINDOW_MS : NaN;
  const nextBoundary = Math.min(...[start, end, cancelDeadline].filter((time) => time > now));
  useEffect(() => {
    if (Number.isFinite(nextBoundary))
      return atVisitStart(nextBoundary, () => refreshClock((tick) => tick + 1));
  }, [nextBoundary]);
  const canMove = !!visit?.staff && mayMoveOrCancel(visit, props.canChange, now);
  const lateCancel = cancelRequiresOwner(start, salon.role, now);
  const mode = (editor === 'move' ? canMove : editableConfirmed && !lateCancel) ? editor : null;
  const [moveDraft, setMoveDraft] = useFormDraft<MoveDraft | null>(`${draftKey}.move`, null);
  const clearMove = useClearFormDraft(`${draftKey}.move`);
  const today = mode === 'move' ? todayIn(props.timeZone) : '';
  const chosenDate = moveDraft?.date ?? visit?.date ?? '';
  const moveDate = chosenDate < today ? today : chosenDate;
  const [times, setTimes] = useState<{ time: string; start: string }[] | null>(null);
  const [timesError, setTimesError] = useState('');
  const [timesAttempt, setTimesAttempt] = useState(0);
  const ask = times?.find((slot) => slot.start === moveDraft?.start);
  const [reason, setReason] = useFormDraft(`${draftKey}.cancelReason`, '');
  const [cancelledBy, setCancelledBy] = useFormDraft<'salon' | 'customer'>(
    `${draftKey}.cancelReason.by`,
    'salon',
  );
  const clearReason = useClearFormDraft(`${draftKey}.cancelReason`);
  const [reasonSubmitted, setReasonSubmitted] = useState(false);
  const badReason = reasonSubmitted && !cancelReason(reason);
  const [refundReason, setRefundReason] = useState('');
  const [correction, setCorrection] = useState<{
    visit: AppointmentDetail;
    action: 'no_show' | 'unpay';
  } | null>(null);
  const [askCancel, setAskCancel] = useState(false);
  const undo = useMoveUndo(draftKey);
  const [notice, setNotice] = useState('');
  const { orgId, locationId } = salon;
  const scope = useRef<AbortController | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown; afterConflict: boolean } | null>(
    null,
  );
  const loadDetail = useCallback(
    async (signal: AbortSignal, afterConflict = false) => {
      try {
        // A reopened card must read the result of the previous card’s pending mutation.
        await pendingVisitWrites.waitFor(salon, id);
        if (signal.aborted) return;
        const detail = await api.appointment(orgId, locationId, id);
        if (!signal.aborted) {
          if (!usableVisit(detail, id, locationId)) {
            setLoadFailure({ cause: new ApiError(200, 'Incomplete visit'), afterConflict });
            return;
          }
          if (afterConflict) refreshSums();
          setVisit(detail);
          setLoadFailure(null);
          if (afterConflict) setNotice(t.visit.conflict);
          return detail;
        }
      } catch (cause) {
        if (!signal.aborted) setLoadFailure({ cause, afterConflict });
      }
    },
    [api, salon, orgId, locationId, id, refreshSums, t.visit.conflict],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    scope.current = controller;
    // Start both reads together. Only the detail is needed to show the card.
    void loadDetail(signal);
    return () => controller.abort();
  }, [loadDetail]);

  /** Only the bonuses the client may use and what for; the rest of the open card stays as it is. */
  const refreshQuote = useCallback(async () => {
    try {
      const detail = await api.appointment(orgId, locationId, id);
      if (usableVisit(detail, id, locationId))
        setVisit((current) =>
          current?.version === detail.version &&
          current.id === detail.id &&
          (current.availableBonusGrosze !== detail.availableBonusGrosze ||
            current.availableBonusServiceGrosze !== detail.availableBonusServiceGrosze)
            ? {
                ...current,
                availableBonusGrosze: detail.availableBonusGrosze,
                availableBonusServiceGrosze: detail.availableBonusServiceGrosze,
              }
            : current,
        );
    } catch {
      // The server checks availability again before taking payment.
    }
  }, [api, orgId, locationId, id]);

  // The account balance and eligible products may change while this visit is open.
  const quoteOpen =
    props.canChange && visit?.status === 'completed' && !visit.paidAt && !!visit.customer;
  useEffect(() => {
    if (!quoteOpen) return;
    let reading = false;
    async function refresh() {
      if (reading || locked.current || AppState.currentState === 'background') return;
      reading = true;
      await refreshQuote();
      reading = false;
    }
    const timer = setInterval(refresh, 15000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [quoteOpen, refreshQuote]);

  useEffect(() => {
    if (lookOnly) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.visitPhotos(orgId, locationId, id).then(
      (pictures) => {
        if (signal.aborted) return;
        if (
          !Array.isArray(pictures?.items) ||
          !pictures.items.every(
            (photo) =>
              typeof photo?.id === 'string' && typeof photo.url === 'string' && photo.url.trim(),
          )
        ) {
          setPhotoFailure({ cause: new ApiError(200, 'Incomplete visit photos') });
          return;
        }
        setPhotoFailure(null);
        setPhotos(pictures);
      },
      (cause) => {
        if (!signal.aborted) setPhotoFailure({ cause });
      },
    );
    return () => controller.abort();
  }, [api, orgId, locationId, id, photoAttempt, lookOnly]);

  const customerId = visit?.customer?.id;
  useEffect(() => {
    if (!customerId || lookOnly) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read(client: string) {
      try {
        const { products } = await api.customer(orgId, client, signal);
        if (!signal.aborted) setBought(boughtBefore(products, id, props.timeZone, props.locale));
      } catch {
        // Only a hint for the sale: whoever may not see the client gets the card without it.
      }
    }
    void read(customerId);
    return () => controller.abort();
  }, [api, orgId, customerId, id, lookOnly, props.timeZone, props.locale]);

  // Android "back" closes the card instead of the app (the client card handles it itself).
  const checkingOut =
    checkout && !!visit && visitPrimaryAction(visit, props.canChange, now) === 'payment';
  useEffect(() => {
    if (clientOpen || checkingOut || selling) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isDraftSave(locked.current)) onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, clientOpen, checkingOut, selling]);

  const { onSettled } = props;
  const settled =
    !!visit &&
    (!!visit.paidAt || visit.status === 'no_show' || visit.status === 'cancelled') &&
    !busy &&
    !actionError;
  useEffect(() => {
    if (settled) onSettled?.();
  }, [settled, onSettled]);

  async function run(
    name: VisitAction,
    action: (v: AppointmentDetail) => Promise<AppointmentDetail>,
    onSaved?: (updated: AppointmentDetail) => void,
  ): Promise<boolean> {
    const signal = scope.current?.signal;
    if (!visit || locked.current || !signal || signal.aborted) return false;
    locked.current = name;
    setPendingAction(name);
    setLoadFailure(null);
    setActionError(null);
    setNotice('');
    try {
      const updated = await pendingVisitWrites.track(salon, id, action(visit));
      onSaved?.(updated);
      if (signal.aborted) return false;
      setCorrection(null);
      setVisit(updated);
      props.onChanged();
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        setCorrection(null);
        // A confirmation applies only to the version the employee reviewed.
        if (name === 'cancel') setAskCancel(false);
        if (name === 'move') {
          setMoveDraft({ date: moveDate, start: null });
          setTimes(null);
          setTimesAttempt((n) => n + 1);
        }
        if (isDraftSave(name) || name === 'status') props.onChanged();
        const fresh = await loadDetail(signal, true);
        if (signal.aborted) return false;
        // Still to be paid (often our own lost answer): keep what was typed, above the new sums.
        if (
          checkout &&
          fresh &&
          visitPrimaryAction(fresh, props.canChange, serverNow()) === 'payment'
        )
          setActionError({ action: 'settle', message: t.visit.conflict });
        else setCheckout(false);
      } else if (
        name === 'cancel' &&
        e instanceof ApiError &&
        e.status === 403 &&
        e.code === 'CANCEL_TOO_LATE'
      ) {
        setActionError({ action: name, message: t.visit.cancelTooLate });
      } else if (e instanceof VisitAmountChanged) {
        refreshSums();
        setActionError({ action: name, message: t.checkout.changed });
      } else if (e instanceof ApiError && e.code === 'HAS_PRODUCT_SALES') {
        setActionError({ action: name, message: t.visit.soldFirst });
      } else if (name === 'settle' && voucherRefusal(e, t)) {
        setActionError({ action: name, message: voucherRefusal(e, t), voucher: true });
      } else if (name === 'settle' && e instanceof ApiError && e.code === 'LOYALTY_NOT_ENOUGH') {
        setActionError({ action: name, message: bonusErrorText(e, t) ?? errorText(e, t) });
        await loadDetail(signal);
      } else {
        const kind = createProblem(e);
        setActionError({
          action: name,
          message: kind === 'other' ? errorText(e, t) : t.newVisit.problem[kind],
        });
      }
      return false;
    } finally {
      locked.current = null;
      if (!signal.aborted) setPendingAction(null);
    }
  }

  // The sales section is memoized and waits for this answer, so the function must stay the same.
  const arrive = useRef<() => Promise<boolean>>(async () => false);
  useLayoutEffect(() => {
    arrive.current = () =>
      run('arrival', (a) =>
        api.setStatus(salon.orgId, salon.locationId, a.id, a.version, 'completed'),
      );
  });
  const markCame = useCallback(() => arrive.current(), []);

  // Free times of the same specialist and service on the chosen day.
  const serviceId = visit?.service.id;
  const staffId = visit?.staff?.id;
  useEffect(() => {
    if (mode !== 'move' || !moveDate || !serviceId || !staffId) return;
    let alive = true;
    setTimes(null);
    setTimesError('');
    api
      .availability(orgId, locationId, { serviceId, staffId, date: moveDate })
      .then((a) => alive && setTimes(freeTimes(a, staffId, moveDate)))
      .catch((e: unknown) => alive && setTimesError(errorText(e, t)));
    return () => {
      alive = false;
    };
  }, [api, orgId, locationId, mode, moveDate, serviceId, staffId, t, timesAttempt]);

  function chooseMoveDate(date: string) {
    setTimes(null);
    setMoveDraft({ date, start: null });
  }

  const v = t.visit;
  const inlineError = (name: VisitAction) =>
    actionError?.action === name ? <ErrorText>{actionError.message}</ErrorText> : null;
  const detailError = loadFailure && (
    <>
      <ErrorText>{errorText(loadFailure.cause, t)}</ErrorText>
      <Button
        label={t.day.refresh}
        kind="secondary"
        busy={busy}
        onPress={async () => {
          const signal = scope.current?.signal;
          if (!signal || signal.aborted || locked.current) return;
          locked.current = 'refresh';
          setPendingAction('refresh');
          try {
            await loadDetail(signal, loadFailure.afterConflict);
          } finally {
            locked.current = null;
            if (!signal.aborted) setPendingAction(null);
          }
        }}
      />
    </>
  );
  const back = <Button kind="link" label={v.back} disabled={savingDraft} onPress={onBack} />;
  if (!visit) {
    return (
      <View style={styles.screen}>
        <View style={styles.row}>{back}</View>
        {detailError ?? <Text style={styles.muted}>{t.loading}</Text>}
      </View>
    );
  }

  function refreshMergedVisit() {
    props.onChanged();
    refreshSums();
    if (scope.current) void loadDetail(scope.current.signal);
  }

  if (clientOpen && visit.customer) {
    return (
      <ClientScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={visit.customer.id}
        timeZone={props.timeZone}
        onMerged={refreshMergedVisit}
        onBookAgain={props.onBookAgain}
        onBack={() => setClientOpen(false)}
      />
    );
  }

  const maySell =
    props.canChange &&
    !!visit.customer &&
    (visit.status === 'confirmed' || visit.status === 'completed') &&
    todayIn(props.timeZone, new Date(visit.start)) === todayIn(props.timeZone) &&
    (salon.role !== 'staff' || (!!props.ownStaffId && visit.staff?.id === props.ownStaffId));
  if (selling && visit.customer)
    return (
      <CounterSaleScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        mayFindClients={false}
        buyer={{
          kind: 'visit',
          appointmentId: visit.id,
          name: visit.customer.name,
          staffName: visit.staff?.displayName ?? '',
          staffId: visit.staff?.id,
          onBill: visit.status === 'completed' && !visit.paidAt && !visit.checkoutMethod,
        }}
        onBack={() => {
          setSelling(false);
          refreshSums();
          const signal = scope.current?.signal;
          if (signal) void loadDetail(signal);
          props.onChanged();
        }}
      />
    );

  const primary = visitPrimaryAction(visit, props.canChange, now);
  // Whoever may change the visit puts products on its bill, a specialist only on their own.
  const sellsHere =
    salon.role !== 'staff' || (!!props.ownStaffId && visit.staff?.id === props.ownStaffId);
  const wishes = wishLines(visit.wishes, v);
  const auto = !!visit.autoCompletedAt;
  const mayCorrect = !auto || salon.role !== 'staff';
  const settles = primary === 'payment';
  // A sum is promised only while the products on the bill are known for sure.
  const dueGrosze =
    visit.priceGrosze !== null && totalKey === salesKey && !salesBusy
      ? readVisitDue({
          ...visit,
          productsGrosze,
          voucherGrosze: voucherTotal ?? visit.voucherGrosze,
        })
      : null;
  const setStatus = (status: 'completed' | 'no_show') =>
    run(status === 'completed' ? 'arrival' : 'status', (a) =>
      api.setStatus(salon.orgId, salon.locationId, a.id, a.version, status),
    );
  const checkoutError =
    actionError?.action === 'settle' || actionError?.action === 'arrival'
      ? actionError.message
      : undefined;
  if (checkout && settles)
    return (
      <VisitCheckout
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        visit={{
          ...visit,
          productsGrosze,
          voucherGrosze: voucherTotal ?? visit.voucherGrosze,
        }}
        mayTip={mayCorrect}
        sumsKey={salesKey}
        onProducts={changeTotal}
        onVouchers={setVoucherTotal}
        onCame={markCame}
        timeZone={props.timeZone}
        maySell={sellsHere}
        onHanded={() => {
          setSalesKey((key) => key + 1);
          void refreshQuote();
        }}
        busy={busy}
        error={actionError?.voucher ? undefined : checkoutError}
        refusedVoucher={actionError?.voucher ? checkoutError : undefined}
        noShow={
          !onSettled ? null : visit.status === 'confirmed' || (auto && mayCorrect) ? (
            <>
              {inlineError('status')}
              <Button
                kind="link"
                label={t.accounting.cameNot}
                disabled={busy}
                onPress={() => askCorrection('no_show')}
              />
            </>
          ) : auto ? (
            <Text style={styles.muted}>{t.accounting.noShowHint}</Text>
          ) : null
        }
        onClose={() => {
          setCheckout(false);
          setActionError(null);
        }}
        onPay={(settlement) => {
          const signal = scope.current?.signal;
          void run(
            'settle',
            (a) =>
              settleVisit(api, orgId, locationId, a, settlement, (saved) => {
                if (signal?.aborted) return;
                setVisit(saved);
                props.onChanged();
              }),
            () => {
              setCheckout(false);
              clearTip();
              // Visits settled one after another go straight to the next one.
              if (!onSettled) setFinishing(true);
            },
          );
        }}
      />
    );
  const badPrice =
    visit.priceGrosze !== null &&
    (!Number.isSafeInteger(visit.priceGrosze) ||
      visit.priceGrosze < 0 ||
      visit.priceGrosze > 10_000_000);
  const tipValue = parseTip(tipText ?? tipInput(visit.tipGrosze));
  const tipMessage =
    tipValue === null
      ? v.tipInvalid
      : actionError?.action === 'tip'
        ? actionError.message
        : undefined;
  const reasonMessage = badReason
    ? v.badReason
    : actionError?.action === 'cancel'
      ? actionError.message
      : undefined;
  const needsReason =
    correction?.action === 'unpay' &&
    todayIn(props.timeZone, new Date(visit.start)).slice(0, 7) <
      todayIn(props.timeZone).slice(0, 7);
  const setPaid = (paid: boolean, method?: PaymentMethod | null) =>
    run('payment', (a) =>
      needsReason && !paid
        ? api.setPaid(
            salon.orgId,
            salon.locationId,
            a.id,
            a.version,
            false,
            undefined,
            undefined,
            undefined,
            undefined,
            refundReason,
          )
        : api.setPaid(salon.orgId, salon.locationId, a.id, a.version, paid, method),
    );

  // Task 229: the tip — only a note for the report and "Kasa dnia".
  const tipField = () => (
    <View style={{ gap: 6 }} testID="tip-field">
      <Text style={styles.label}>{fill(v.tip, { currency: currencySign(salon.currency) })}</Text>
      <TextInput
        accessibilityLabel={fill(v.tip, { currency: currencySign(salon.currency) })}
        accessibilityHint={tipMessage ?? v.tipHint}
        aria-describedby="visit-tip-description"
        aria-invalid={tipValue === null}
        placeholder="0"
        keyboardType="decimal-pad"
        value={tipText ?? tipInput(visit.tipGrosze)}
        onChangeText={(text) => {
          setTipText(text);
          setActionError(null);
        }}
        editable={!busy}
        style={[styles.input, tipValue === null && styles.invalidInput]}
      />
      <View nativeID="visit-tip-description">
        {tipMessage ? (
          <ErrorText>{tipValue === null ? `! ${tipMessage}` : tipMessage}</ErrorText>
        ) : (
          <Text style={styles.muted}>{v.tipHint}</Text>
        )}
      </View>
      <View style={styles.row}>
        <Button
          kind="secondary"
          label={v.tipSave}
          busy={busy}
          disabled={tipValue === null || tipValue === visit.tipGrosze}
          onPress={() => {
            if (tipValue === null) return;
            void run(
              'tip',
              (a) => api.setTip(salon.orgId, salon.locationId, a.id, a.version, tipValue),
              clearTip,
            );
          }}
        />
      </View>
    </View>
  );

  const short = (grosze: number) => visitMoney(grosze, salon.currency, props.locale, true);
  const started = Date.parse(visit.start) <= now;
  const completed = visit.status === 'completed';
  const paid = completed && !!visit.paidAt;
  const discount = visit.discountGrosze ?? 0;
  const netGrosze = visit.priceGrosze === null ? null : visit.priceGrosze - discount;
  const taxes =
    completed && netGrosze !== null
      ? taxLines(visitTax({ ...visit, productsGrosze }), props.locale)
      : [];
  // A payment made without the checkout can still be corrected in place, as before.
  const paidPlainly = paid && !visit.checkoutMethod;
  const mayEdit = props.canChange && completed && mayCorrect && (paid || auto);
  const editing = mayEdit && correcting;
  // N10: until the end of the day of the visit.
  const mayFinish =
    paid &&
    !lookOnly &&
    props.canChange &&
    mayCorrect &&
    !!visit.customer &&
    visit.date === todayIn(props.timeZone);
  const bookAgain = visit.status !== 'confirmed' && !lookOnly && props.onBookAgain;

  function askCorrection(action: 'no_show' | 'unpay') {
    if (!visit || locked.current) return;
    setActionError(null);
    // The server keeps sold products: they have to be taken off by hand first.
    if (action === 'no_show' && (productsGrosze ?? 0) > 0)
      setActionError({ action: 'status', message: v.soldFirst });
    else if (visit.paidAt) {
      setRefundReason('');
      setCorrection({ visit, action });
    } else void setStatus('no_show');
  }
  function correctionText() {
    // A tip saved apart from the checkout stays on the visit.
    const tip = visit!.checkoutMethod ? visit!.tipGrosze : 0;
    if (netGrosze === null || productsGrosze === undefined)
      return tip > 0 ? v.reverseWithTip : v.reversePayment;
    const taxed = taxes.reduce((sum, [, cents]) => sum + cents, 0);
    const words = { amount: short(netGrosze + productsGrosze + taxed), tip: short(tip) };
    const bonus = visit!.paidBonusGrosze ?? 0;
    return (
      fill(tip > 0 ? v.payTipReversed : v.payReversed, words) +
      (bonus > 0 ? ' ' + fill(v.bonusReturned, { amount: short(bonus) }) : '')
    );
  }
  const openEditor = (next: 'move' | 'cancel') => {
    setActionError(null);
    if (next === 'move') setTimes(null);
    setReasonSubmitted(false);
    setAskCancel(false);
    shownEditor.current = null;
    setEditor(next);
  };
  const cancelButton = (
    <Button kind="link" label={v.cancel} disabled={busy} onPress={() => openEditor('cancel')} />
  );
  const moveButton = (kind: 'primary' | 'secondary') => (
    <Button kind={kind} label={v.move} disabled={busy} onPress={() => openEditor('move')} />
  );
  const approveButton = (kind: 'primary' | 'secondary') => (
    <Button
      kind={kind}
      label={v.approve}
      busy={busy}
      onPress={() =>
        void run('approve', (a) => api.approve(salon.orgId, salon.locationId, a.id, a.version))
      }
    />
  );
  const upcoming = primary === 'upcoming';
  const arrivalButton = (kind: 'primary' | 'secondary') => (
    <Button
      kind={kind}
      label={v.markCame}
      busy={busy}
      onPress={() => void setStatus('completed')}
    />
  );
  // The editor takes over the lower part, so its own buttons are the only ones to press.
  const footer = mode ? null : upcoming ? (
    visit.awaitingApproval ? (
      approveButton('primary')
    ) : canMove ? (
      <View style={styles.footerRow}>
        <View style={styles.footerMain}>{moveButton('primary')}</View>
        <View style={{ flexShrink: 1, justifyContent: 'center' }}>{cancelButton}</View>
      </View>
    ) : (
      cancelButton
    )
  ) : primary === 'arrival' ? (
    arrivalButton('primary')
  ) : settles ? (
    <Button
      label={dueGrosze === null ? t.checkout.settle : `${t.checkout.settle} · ${short(dueGrosze)}`}
      disabled={busy || salesBusy}
      onPress={() => {
        setActionError(null);
        setCheckout(true);
      }}
    />
  ) : null;

  return (
    <VisitActionLayout
      scrollRef={scroll}
      contentStyle={styles.screen}
      error={
        upcoming ? (
          <>
            {inlineError('approve')}
            {!mode && inlineError('move')}
            {!busy && props.canChange && undo.move && undo.move.after.version === visit.version && (
              <MoveUndo
                key={undo.move.expires}
                move={undo.move}
                t={t}
                timeZone={props.timeZone}
                onUndo={() => {
                  const move = undo.take();
                  if (move) void run('move', () => restoreMove(api, salon, move));
                }}
              />
            )}
          </>
        ) : checkoutError ? (
          <ErrorText>{checkoutError}</ErrorText>
        ) : null
      }
      action={footer}
    >
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        {back}
        {mayEdit ? (
          <Button
            kind="link"
            label={v.edit}
            expanded={editing}
            disabled={busy}
            onPress={() => {
              setActionError(null);
              setCorrecting(!editing);
            }}
          />
        ) : null}
      </View>
      <VisitHeader
        inProgress={inProgress}
        visit={visit}
        v={v}
        checkout={t.checkout}
        timeZone={props.timeZone}
        locale={props.locale}
      >
        {visit.autoCompletedAt ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.muted}>
              {t.checkout.auto} · {clockText(timeIn(visit.autoCompletedAt, props.timeZone))}
            </Text>
            {mayCorrect &&
              visit.history?.map(({ actorName, at, data }, index) => {
                if (
                  !actorName ||
                  !data ||
                  typeof data !== 'object' ||
                  !('from' in data) ||
                  !('to' in data)
                )
                  return null;
                const { from, to } = data;
                if (
                  (from !== 'completed' && from !== 'no_show') ||
                  (to !== 'completed' && to !== 'no_show' && to !== 'cancelled')
                )
                  return null;
                return (
                  <Text key={index} style={styles.muted}>
                    {actorName} · {clockText(timeIn(at, props.timeZone))} · {v.status[from]} →{' '}
                    {v.status[to]}
                  </Text>
                );
              })}
          </View>
        ) : null}
      </VisitHeader>
      {customerId && !lookOnly ? (
        <LastVisit
          // A merged card has another history.
          key={customerId}
          api={api}
          salon={salon}
          t={t}
          locale={props.locale}
          timeZone={props.timeZone}
          visitId={id}
          wishes={visit.wishes}
        />
      ) : null}

      {detailError}
      {visit.owedGrosze &&
      visit.owedGrosze > 0 &&
      (visit.status === 'confirmed' || visit.status === 'completed') ? (
        <Card>
          <Text style={styles.value}>
            {fill(t.clients.guard.owes, {
              sum: visitMoney(visit.owedGrosze, salon.currency, props.locale),
            })}
          </Text>
          {props.canChange && (!visit.paidAt || mayCorrect) ? (
            <Button
              kind="secondary"
              label={v.noShowsPaid}
              busy={pendingAction === 'noShowsPaid'}
              disabled={busy}
              onPress={() =>
                void run('noShowsPaid', (a) =>
                  api.payNoShows(salon.orgId, salon.locationId, a.id, a.version),
                )
              }
            />
          ) : null}
          {inlineError('noShowsPaid')}
        </Card>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={styles.notice}>
          {notice}
        </Text>
      ) : null}
      {editing ? (
        <Card>
          <View style={{ gap: 10 }} testID="visit-edit">
            {paidPlainly ? (
              // Task 227: on a paid visit a tap changes only how it was paid.
              <PaymentMethodPicker
                t={t}
                value={visit.paymentMethod}
                onChange={(next) => void setPaid(true, next)}
                disabled={busy}
              />
            ) : null}
            {paidPlainly && !auto ? tipField() : null}
            {auto ? (
              <Button
                kind="secondary"
                label={v.markNoShow}
                busy={busy}
                onPress={() => askCorrection('no_show')}
              />
            ) : null}
            {paid ? (
              <Button
                kind="secondary"
                label={v.unmarkPaid}
                busy={busy}
                onPress={() => askCorrection('unpay')}
              />
            ) : null}
            {correction ? null : inlineError('status')}
            {correction ? null : inlineError('payment')}
          </View>
        </Card>
      ) : null}
      {correction && correction.visit === visit ? (
        <VisitCorrectionDialog
          title={correction.action === 'no_show' ? v.paidNoShowAsk : v.unpayAsk}
          text={correctionText()}
          disabled={needsReason && !refundReason.trim()}
          no={v.keepPayment}
          yes={correction.action === 'no_show' ? v.missedYes : v.unpayYes}
          busy={busy}
          error={
            actionError?.action === 'status' || actionError?.action === 'payment'
              ? // The offline banner is behind this window, so the reason is said here too.
                actionError.message || t.error.network
              : undefined
          }
          onNo={() => {
            setCorrection(null);
            setActionError(null);
          }}
          onYes={() =>
            void (correction.action === 'no_show' ? setStatus('no_show') : setPaid(false))
          }
        >
          {needsReason ? (
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>{t.day.tillMoveNote}</Text>
              <TextInput
                accessibilityLabel={t.day.tillMoveNote}
                value={refundReason}
                editable={!busy}
                maxLength={300}
                onChangeText={setRefundReason}
                style={styles.input}
              />
            </View>
          ) : null}
        </VisitCorrectionDialog>
      ) : null}
      {auto && mayCorrect && props.canChange && visit.status === 'no_show' ? (
        <>
          {inlineError('arrival')}
          <Button
            kind="link"
            label={v.markCame}
            busy={busy}
            onPress={() => void setStatus('completed')}
          />
        </>
      ) : null}

      <VisitClientCard
        customer={visit.customer}
        t={t}
        onOpen={lookOnly ? undefined : () => setClientOpen(true)}
      />

      {salon.role !== 'staff' &&
      !lookOnly &&
      visit.customer?.phone &&
      !mode &&
      !editing &&
      !busy ? (
        <MergeCards
          key={visit.customer.id}
          api={api}
          orgId={orgId}
          id={visit.customer.id}
          locale={props.locale}
          t={t}
          onMerged={refreshMergedVisit}
        />
      ) : null}
      {maySell && !settles && !mode && !editing ? (
        <Button
          label={counterSaleWords[props.locale].sellProduct}
          disabled={busy}
          onPress={() => setSelling(true)}
        />
      ) : null}
      {bought.length > 0 ? (
        <View testID="bought-before" style={{ gap: 8 }}>
          <Text role="heading" style={saleStyles.section}>
            {counterSaleWords[props.locale].boughtBefore}
          </Text>
          <Card>
            {bought.slice(0, 3).map(({ name, date }, index) => (
              <SaleLine key={index} first={index === 0} label={name} value={date} />
            ))}
          </Card>
        </View>
      ) : null}

      <Card>
        <View style={styles.service}>
          <Text style={[styles.section, styles.serviceName]}>{visit.service.name}</Text>
          {netGrosze === null ? null : badPrice ? (
            <View style={styles.invalidPrice}>
              <ErrorText>! {t.loyalty.problem.cost}</ErrorText>
            </View>
          ) : (
            <Text style={styles.section}>{short(netGrosze)}</Text>
          )}
        </View>
        <Text style={styles.muted}>
          {visit.durationMinutes} {v.minutes} · {visit.staff?.displayName ?? t.day.unassigned}
        </Text>
        {visit.promoCode ? (
          <Text style={styles.muted}>{promoLine(visit.promoCode, props.locale)}</Text>
        ) : discount > 0 ? (
          <Text style={styles.muted}>
            {t.checkout.discount}: −{short(discount)}
          </Text>
        ) : null}
        {visit.checkoutServices?.map((item) => (
          <Text key={item.id} style={styles.muted}>
            {item.name} · {short(item.priceGrosze)}
          </Text>
        ))}

        {visit.note ? (
          <View style={styles.visitNote}>
            <Text style={styles.label}>{v.note}</Text>
            <Text style={styles.value}>{visit.note}</Text>
          </View>
        ) : null}

        {completed && (visit.paymentNote || (paid && props.canChange && mayCorrect)) ? (
          <View style={{ gap: 4 }}>
            {visit.paymentNote ? <Text style={styles.label}>{t.checkout.noteTitle}</Text> : null}
            <PaymentNote
              t={t}
              note={visit.paymentNote ?? ''}
              about={clockText(visit.time) + ' ' + (visit.customer?.name ?? t.day.walkIn)}
              save={
                props.canChange && (mayCorrect || !paid)
                  ? async (note) => {
                      const next = await api.setPaymentNote(orgId, locationId, id, note);
                      // Nothing else of the open card may move with it.
                      setVisit(
                        (current) => current && { ...current, paymentNote: next.paymentNote },
                      );
                    }
                  : undefined
              }
            />
          </View>
        ) : null}

        {/* Task 80: what the client asked for when booking (the server shows them by permission). */}
        {wishes.length > 0 || visit.wishes?.drinkName ? (
          <CardLine>
            <View style={styles.wishes}>
              <Text style={styles.wish}>{v.wish}:</Text>
              {visit.wishes?.drinkName ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  {visit.wishes.drinkPhotoUrl ? (
                    <Image
                      accessible={false}
                      source={{ uri: api.absoluteUrl(visit.wishes.drinkPhotoUrl) }}
                      style={{ width: 32, height: 32, borderRadius: 4 }}
                    />
                  ) : null}
                  <Text style={styles.wish}>
                    {visit.wishes.drinkPhotoUrl ? '' : '☕ '}
                    {visit.wishes.drinkName}
                  </Text>
                </View>
              ) : null}
              {wishes.map((line) => (
                <Text key={line} style={styles.wish}>
                  {line.replace(/^✍️ /u, '')}
                </Text>
              ))}
            </View>
          </CardLine>
        ) : null}

        {photoFailure || photos?.items.length ? (
          <>
            <Text style={styles.label}>📷 {v.photos}</Text>
            {photoFailure ? (
              <>
                <ErrorText>{errorText(photoFailure.cause, t)}</ErrorText>
                <Button
                  kind="secondary"
                  label={t.day.refresh}
                  onPress={() => {
                    setPhotoFailure(null);
                    setPhotoAttempt((n) => n + 1);
                  }}
                />
              </>
            ) : null}
            <View style={styles.photos}>
              {photos?.items.map((p, i) => (
                <VisitPhoto
                  key={p.id}
                  uri={api.absoluteUrl(p.url)}
                  label={fill(v.photoAlt, { n: String(i + 1) })}
                  t={t}
                />
              ))}
            </View>
          </>
        ) : null}

        {completed && !lookOnly && sellsHere ? (
          <VisitInvib
            api={api}
            t={t}
            locale={props.locale}
            salon={salon}
            visitId={id}
            service={visit.service.name}
            client={visit.customer?.name ?? ''}
          />
        ) : null}

        {settles ? billSales : null}
        {!(settles && billSales) && completed && (productsGrosze ?? 0) > 0 ? (
          <CardLine>
            <View style={styles.service}>
              <Text style={[styles.value, styles.serviceName]}>{t.products.title}</Text>
              <Text style={styles.section}>{short(productsGrosze!)}</Text>
            </View>
          </CardLine>
        ) : null}
        {taxes.length > 0 ? (
          <CardLine>
            {taxes.map(([label, cents]) => (
              <View key={label} style={styles.service}>
                <Text style={[styles.value, styles.serviceName]}>{label}</Text>
                <Text style={styles.value}>{visitMoney(cents, salon.currency, props.locale)}</Text>
              </View>
            ))}
          </CardLine>
        ) : null}
        {(completed && visit.tipGrosze > 0) || (visit.paidBonusGrosze ?? 0) > 0 ? (
          <CardLine>
            {(visit.paidBonusGrosze ?? 0) > 0 ? (
              <Text style={styles.muted}>
                {v.paymentMethods.bonusy}: {short(visit.paidBonusGrosze!)}
              </Text>
            ) : null}
            {completed && visit.tipGrosze > 0 ? (
              <Text style={styles.muted}>
                {visit.tipPaidOut
                  ? `${t.checkout.paidTips} · ${visit.staff.displayName} ${short(visit.tipGrosze)}`
                  : fill(v.tipShown, { amount: short(visit.tipGrosze) })}
              </Text>
            ) : null}
          </CardLine>
        ) : null}
        {usedProductsCard && (!paid || editing) ? <CardLine>{usedProductsCard}</CardLine> : null}
      </Card>

      {mayFinish && !editing ? (
        <Button
          kind="secondary"
          label={finishWords[props.locale].open}
          disabled={busy}
          onPress={() => setFinishing(true)}
        />
      ) : null}
      {mayFinish && finishing ? (
        <FinishVisit
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          timeZone={props.timeZone}
          visit={visit}
          draftKey={`${draftKey}.finish`}
          onVisit={(next) => {
            setVisit(next);
            props.onChanged();
          }}
          onClose={() => {
            setFinishing(false);
            // The products used are read again with the bill.
            refreshSums();
          }}
        />
      ) : null}

      {props.canChange && visit.awaitingApproval ? (
        <>
          <Text style={styles.muted}>{v.approveHint}</Text>
          {upcoming ? null : approveButton('secondary')}
        </>
      ) : null}
      {upcoming ? null : inlineError('approve')}
      {visit.status === 'no_show' && !lookOnly && (
        <RebookOfferSection api={api} orgId={orgId} locationId={locationId} id={id} t={t} />
      )}
      {mayCorrect && !visit.paidBonusGrosze && mayUseCoupons(visit, props.canChange) ? (
        <VisitCouponsSection
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          visit={visit}
          onVisit={(next) => {
            setVisit(next);
            props.onChanged();
          }}
        />
      ) : null}
      {!lookOnly && (visit.status === 'confirmed' || visit.status === 'completed') ? (
        // Task Q3 (screen D): products the client put aside for this visit.
        <ToHandSection
          key={`reservations-${reservationKey}`}
          visit={visit}
          timeZone={props.timeZone}
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          appointmentId={visit.id}
          canChange={props.canChange && !visit.checkoutMethod && (!visit.paidAt || mayCorrect)}
          completed={visit.status === 'completed'}
          onHanded={() => setSalesKey((k) => k + 1)}
        />
      ) : null}
      {!lookOnly &&
      (visit.status === 'completed' || (props.canChange && visit.status === 'confirmed')) ? (
        // Task 396: products the client bought at the visit.
        <ProductSalesSection
          onRemoved={refreshReservations}
          visitStaffId={visit.staff?.id}
          completed={visit.status === 'completed'}
          key={salesKey}
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          appointmentId={visit.id}
          onTotal={changeTotal}
          placeSales={setBillSales}
          maySell={settles && sellsHere}
          prepare={markCame}
          onBusy={setSalesBusy}
          hideEmptyUsed={!started}
          totalOnly={props.canChange && completed && (!paid || (mayEdit && !editing))}
          placeUsedProducts={setUsedProductsCard}
          canChange={props.canChange && !visit.checkoutMethod && (!visit.paidAt || mayCorrect)}
        />
      ) : null}
      {paidPlainly && !visit.paidBonusGrosze && props.canChange && (editing || !mayEdit) ? (
        // Task 542: the client pays the visit (or a part) with a gift voucher.
        <VisitVoucherSection
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          appointmentId={visit.id}
          toPayGrosze={netGrosze}
          serviceName={visit.service.name}
        />
      ) : null}

      {visit.status === 'cancelled' && visit.cancelReason ? (
        <Card>
          <Text style={styles.label}>{v.cancelReasonLabel}</Text>
          <Text style={styles.value}>{visit.cancelReason}</Text>
        </Card>
      ) : null}

      {bookAgain && visit.customer && visit.staff && mayBookAgain(visit, true) ? (
        <Button
          kind="secondary"
          label={v.bookAgain}
          disabled={savingDraft}
          onPress={() => {
            const preset = presetFromVisit(visit, todayIn(props.timeZone));
            if (preset) props.onBookAgain?.(preset);
          }}
        />
      ) : null}

      {editableConfirmed && !upcoming ? (
        <View style={styles.pair}>
          {primary !== 'arrival' ? (
            <View style={styles.half}>{arrivalButton('secondary')}</View>
          ) : null}
          <View style={styles.half}>
            <Button
              kind="secondary"
              label={v.markNoShow}
              busy={busy}
              onPress={() => askCorrection('no_show')}
            />
          </View>
        </View>
      ) : null}
      {editing ? null : inlineError('status')}
      {editableConfirmed && !mode && (!upcoming || visit.awaitingApproval) ? (
        <>
          {upcoming && canMove ? moveButton('secondary') : null}
          {lateCancel ? <Text style={styles.muted}>{v.cancelTooLate}</Text> : cancelButton}
        </>
      ) : null}

      {mode ? (
        <View
          key={mode}
          onLayout={({ nativeEvent }) => {
            if (shownEditor.current === mode) return;
            shownEditor.current = mode;
            scroll.current?.scrollTo({ y: nativeEvent.layout.y - 12, animated: true });
          }}
        >
          {mode === 'move' ? (
            <Card>
              <Text style={styles.label}>{v.moveTitle}</Text>
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  label="‹"
                  a11yLabel={v.previousDay}
                  disabled={busy || moveDate <= today}
                  onPress={() => chooseMoveDate(addDays(moveDate, -1))}
                />
                <Text style={styles.dayName}>{dayTitle(moveDate, props.locale)}</Text>
                <Button
                  kind="secondary"
                  label="›"
                  a11yLabel={v.nextDay}
                  disabled={busy}
                  onPress={() => chooseMoveDate(addDays(moveDate, 1))}
                />
              </View>
              {ask ? (
                <>
                  <Text accessibilityLiveRegion="polite" style={styles.value}>
                    {fill(v.moveAsk, {
                      when: `${dayTitle(moveDate, props.locale)} ${clockText(ask.time)}`,
                    })}
                  </Text>
                  {inlineError('move')}
                  <View style={styles.row}>
                    <Button
                      label={v.yes}
                      busy={busy}
                      onPress={() =>
                        void run(
                          'move',
                          (a) =>
                            api.reschedule(
                              salon.orgId,
                              salon.locationId,
                              a.id,
                              a.version,
                              ask.start,
                            ),
                          (updated) => {
                            clearMove();
                            undo.offer(visit, updated);
                          },
                        ).then((ok) => {
                          if (!ok) return;
                          setEditor(null);
                          setNotice(v.moved);
                        })
                      }
                    />
                    <Button
                      kind="secondary"
                      label={v.no}
                      disabled={busy}
                      onPress={() => setMoveDraft({ date: moveDate, start: null })}
                    />
                  </View>
                </>
              ) : timesError ? (
                <>
                  <ErrorText>{timesError}</ErrorText>
                  <Button
                    kind="secondary"
                    label={t.day.refresh}
                    onPress={() => setTimesAttempt((n) => n + 1)}
                  />
                </>
              ) : !times ? (
                <Text style={styles.muted}>{t.loading}</Text>
              ) : times.length === 0 ? (
                <Text style={styles.muted}>{v.noTimes}</Text>
              ) : (
                <View style={styles.times}>
                  {times.map((s) => (
                    <Pressable
                      accessibilityLabel={clockText(s.time)}
                      key={s.start}
                      accessibilityRole="button"
                      onPress={() => {
                        setActionError(null);
                        setMoveDraft({ date: moveDate, start: s.start });
                      }}
                      style={styles.time}
                    >
                      <Text style={styles.timeText}>{clockText(s.time)}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              <Button
                kind="link"
                label={v.close}
                disabled={busy}
                onPress={() => {
                  clearMove();
                  setEditor(null);
                }}
              />
            </Card>
          ) : null}

          {mode === 'cancel' ? (
            <Card>
              <Text style={styles.label}>{v.cancelledBy}</Text>
              <View role="radiogroup" accessibilityLabel={v.cancelledBy} style={styles.row}>
                {(['salon', 'customer'] as const).map((by) => {
                  const label = by === 'salon' ? v.bySalon : v.client;
                  const selected = by === cancelledBy;
                  return (
                    <Pressable
                      key={by}
                      accessibilityRole="radio"
                      accessibilityLabel={label}
                      accessibilityState={{ checked: selected, disabled: busy }}
                      aria-checked={selected}
                      disabled={busy}
                      style={[styles.time, styles.half]}
                      onPress={() => {
                        setCancelledBy(by);
                        setAskCancel(false);
                      }}
                    >
                      <Text style={styles.timeText}>
                        {selected ? '◉' : '○'} {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.label}>{v.reason}</Text>
              <TextInput
                accessibilityLabel={v.reason}
                accessibilityHint={reasonMessage}
                aria-describedby={reasonMessage ? 'visit-cancel-description' : undefined}
                aria-invalid={badReason}
                value={reason}
                maxLength={300}
                editable={!busy}
                onChangeText={(text) => {
                  setActionError(null);
                  setReason(text);
                  setAskCancel(false);
                }}
                style={[styles.input, badReason && styles.invalidInput]}
              />
              {reasonMessage ? (
                <View nativeID="visit-cancel-description">
                  <ErrorText>{badReason ? `! ${reasonMessage}` : reasonMessage}</ErrorText>
                </View>
              ) : null}
              {askCancel ? (
                <>
                  <Text accessibilityLiveRegion="polite" style={styles.value}>
                    {v.cancelAsk}
                  </Text>
                  <View style={styles.row}>
                    <Button
                      label={v.cancelYes}
                      busy={busy}
                      onPress={() =>
                        void run(
                          'cancel',
                          (a) =>
                            api.cancel(
                              salon.orgId,
                              salon.locationId,
                              a.id,
                              a.version,
                              cancelReason(reason) ?? '',
                              cancelledBy,
                            ),
                          clearReason,
                        ).then((ok) => {
                          if (!ok) return;
                          setEditor(null);
                          setNotice(v.cancelled);
                        })
                      }
                    />
                    <Button
                      kind="secondary"
                      label={v.no}
                      disabled={busy}
                      onPress={() => setAskCancel(false)}
                    />
                  </View>
                </>
              ) : (
                <View style={styles.row}>
                  <Button
                    label={v.cancel}
                    disabled={busy}
                    onPress={() => {
                      setReasonSubmitted(true);
                      if (cancelReason(reason)) setAskCancel(true);
                    }}
                  />
                  <Button
                    kind="link"
                    label={v.close}
                    disabled={busy}
                    onPress={() => {
                      clearReason();
                      setEditor(null);
                    }}
                  />
                </View>
              )}
            </Card>
          ) : null}
        </View>
      ) : null}
    </VisitActionLayout>
  );
}

function VisitPhoto({ uri, label, t }: { uri: string; label: string; t: Dictionary }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <View>
        <ErrorText>{t.error.network}</ErrorText>
        <Button
          kind="secondary"
          label={t.day.refresh}
          a11yLabel={`${t.day.refresh}: ${label}`}
          onPress={() => setFailed(false)}
        />
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(uri)}
    >
      <Image
        source={{ uri }}
        accessibilityIgnoresInvertColors
        style={styles.photo}
        onError={() => setFailed(true)}
      />
    </Pressable>
  );
}

const VisitHeader = memo(function VisitHeader({
  inProgress,
  visit,
  v,
  checkout,
  timeZone,
  locale,
  children,
}: {
  inProgress: boolean;
  visit: AppointmentDetail;
  v: Dictionary['visit'];
  checkout: Dictionary['checkout'];
  timeZone: string;
  locale: Locale;
  children?: ReactNode;
}) {
  // A newer server may know a way to pay that this version of the app does not.
  const method = visit.paymentMethod && v.paymentMethods[visit.paymentMethod];
  const range = visitTimeRange(visit, timeZone);
  return (
    <View style={styles.summary}>
      <Heading>
        {clockText(range.start)}–{clockText(range.end)}
      </Heading>
      <Text style={styles.muted}>{dayTitle(visit.date, locale)}</Text>

      <View style={styles.chips}>
        <Text style={[styles.chip, styles.statusChip, visitBadge(visit, inProgress)]}>
          {v.status[visit.status]}
        </Text>
        {visit.awaitingApproval ? (
          <Text accessibilityLabel={v.awaitingApproval} style={[styles.chip, styles.chipStrong]}>
            ⏳ {v.awaitingApproval}
          </Text>
        ) : null}
        {visit.paidAt ? (
          <Text style={styles.chip}>
            ✓ {v.paid}
            {visit.checkoutMethod === 'mixed'
              ? ' · ' + checkout.mixed.toLowerCase()
              : visit.checkoutMethod === 'voucher'
                ? ' · ' + checkout.voucher.toLowerCase()
                : visit.paymentMethod === 'blik'
                  ? ' · ' + v.paymentMethods.blik
                  : method
                    ? ' · ' + method.toLowerCase()
                    : ''}
          </Text>
        ) : null}
        <Text style={styles.chip}>{visit.source === 'online' ? v.online : v.manual}</Text>
        {visit.firstVisit ? <Text style={styles.chip}>{v.firstVisit}</Text> : null}
        {visit.customer?.birthdayToday ? (
          <Text style={styles.chip}>🎂 {v.birthdayToday}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
});

const styles = themedStyles(() => ({
  visitNote: { backgroundColor: colors.background, borderRadius: 14, padding: 12, gap: 4 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  photo: { width: 88, height: 88, borderRadius: 10, backgroundColor: colors.line },
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 12 },
  summary: { backgroundColor: colors.card, borderRadius: 16, padding: 16, gap: 8 },
  section: { fontSize: 17, fontWeight: '700', color: colors.ink },
  service: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' },
  serviceName: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0 },
  wishes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  wish: { fontSize: 16, color: colors.ink, flexShrink: 1, maxWidth: '100%' },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 130 },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'stretch',
    justifyContent: 'center',
    gap: 6,
  },
  footerMain: { flexGrow: 1, flexShrink: 1, borderRadius: 24, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  chips: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: {
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.soft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    maxWidth: '100%',
  },
  statusChip: { borderWidth: 1 },
  chipStrong: { backgroundColor: colors.accent, color: colors.onAccent },
  label: { marginTop: 8, fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  value: { fontSize: 17, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  notice: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  dayName: { maxWidth: '100%', fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    minWidth: 72,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  timeText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  invalidInput: { borderColor: colors.danger },
  invalidPrice: { borderColor: colors.danger, borderWidth: 1, padding: 8, borderRadius: 12 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
}));
