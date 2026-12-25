import { useLargeText } from './useLargeText';
import { selectVisitBonus, VisitBonus } from './booking/VisitBonus';
import { ShippingCheckout } from './ShippingCheckout';
import { bookingProductsWords } from './bookingProductsWords';
import { visitCopy } from '../locales/visitCopy';
import { FormFeedback } from '../FormFeedback';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ApiError,
  newRequestKey,
  todayIn,
  type ClientApi,
  type ClientAppointment,
  type Locale,
  type ShopOffer,
  type Slot,
  type VisitCoupons,
} from '../api';
import type { BookingPreset } from '../booking';
import {
  errorText,
  formFailure,
  isNetworkError,
  validationField,
  wishFields,
  type FormFailure,
  type WishField,
} from '../errors';
import {
  dayChip,
  formatDay,
  formatMoment,
  formatPrice,
  salonAddress,
  slotsByDay,
  visitActions,
} from '../format';
import { fill, type Dictionary } from '../i18n';
import { directionsUrl } from '../salon';
import { invalidateProductLists } from '../shop';
import { shareSalon, visitShareMessage } from '../share';
import { shareTools } from './shareTools';
import { Button, Card, Chip, colors, ErrorText, Heading, Pressable } from '../ui';
import { WishesPicker } from '../WishesPicker';
import { VisitPhotos } from '../WishPhotosPicker';
import { ReviewCard } from '../ReviewCard';
import { missingCalendarLink } from './visitCardWords';
import { VisitLinkButton } from './VisitLinkButton';
import { VisitProductsCard, CompletedVisitProducts } from './VisitProductsCard';
import { MoveProductsCard } from './MoveProductsCard';
import { asksWishes, wishesToSend, type VisitWishes } from '../wishes';

// Copy specific to the visits flow, including every supported client locale.
export const visitLabels = {
  pl: {
    rate: 'Oceń wizytę',
    again: 'Zapisz ponownie',
  },
  en: { rate: 'Rate visit', again: 'Book again' },
  uk: {
    rate: 'Оцінити візит',
    again: 'Записатися знову',
  },
  ru: {
    rate: 'Оценить визит',
    again: 'Записаться снова',
  },
  tr: {
    rate: 'Ziyareti değerlendir',
    again: 'Tekrar randevu al',
  },
  sq: {
    rate: 'Vlerëso vizitën',
    again: 'Rezervo përsëri',
  },
} satisfies Record<Locale, Record<'rate' | 'again', string>>;

export function visitDrink(visit: ClientAppointment, t: Dictionary) {
  if (!visit.wishes) return null;
  const { drink, drinkName, drinkId } = visit.wishes;
  return (
    drinkName ||
    visit.wishQuestions?.drinkMenu?.find((item) => item.id === drinkId)?.name ||
    (drink && drink !== 'none' ? t.wishStep.drink[drink] : null)
  );
}

/** Preserve the confirmed action and its key when the server may still apply it. */
export function visitChangeRetry(cause: unknown): 'pending' | 'network' | null {
  if (cause instanceof ApiError && cause.code === 'REQUEST_IN_PROGRESS') return 'pending';
  if (isNetworkError(cause) || (cause instanceof Error && cause.name === 'AbortError')) {
    return 'network';
  }
  return null;
}

/**
 * One visit: when, what, with whom, where and for how much; change the time or cancel (both
 * ask first, until the salon's deadline), pick one of my coupons, call the salon, book again.
 */
export function VisitScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** The visit as the list showed it; refreshed from the server on opening. */
  visit: ClientAppointment;
  initialAction?: 'move' | 'review';
  onBack: () => void;
  /** "Book again": the booking in the app with the same service and specialist. */
  onBook: (slug: string, name: string, preset: BookingPreset) => void;
  /** Reload the list on return after a change or an uncertain write. */
  onChanged: (updated?: ClientAppointment) => void;
  onSessionEnded: () => void;
}) {
  const large = useLargeText();
  const mutedStyle = [styles.muted, large && { lineHeight: undefined }];
  const { api, t, locale, onBack, onSessionEnded } = props;
  const [details, setVisit] = useState<ClientAppointment | null>(null);
  const visit = details ?? props.visit;
  const visitId = visit.id;
  const [wishFailure, setWishFailure] = useState<FormFailure | null>(null);
  const [invalidWish, setInvalidWish] = useState<WishField>();
  // Keep only fields edited on this screen. Untouched wishes follow the refreshed appointment.
  const [wishEdits, setWishEdits] = useState<Partial<VisitWishes>>({});
  const wishDraft = { ...visit.wishes, ...wishEdits };

  const [asking, setAsking] = useState(false);
  const changingVisit = useRef(false);
  const [changeFailure, setChangeFailure] = useState<ReturnType<typeof visitChangeRetry>>(null);
  const [moveError, setMoveError] = useState('');
  const [lateAction, setLateAction] = useState<'cancel' | 'move' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormFailure | null>(null);
  const [done, setDone] = useState('');
  const [delivery, setDelivery] = useState<{ offer: ShopOffer; productName: string } | null>(null);
  /** "Change time": the specialist's free times (null while loading), the day and the time picked. */
  const [moving, setMoving] = useState(false);
  const loadingSlots = useRef(false);
  const [slotFailure, setSlotFailure] = useState<FormFailure | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [pickedDay, setPickedDay] = useState('');
  const [pending, setPending] = useState<Slot | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  // One key per "Yes": a second tap or a retry after a lost answer cancels once.
  const keyRef = useRef<string | null>(null);
  const moveKeyRef = useRef<{ start: string; key: string } | null>(null);
  /** My coupons for this visit (task 10d): loaded while the visit can still be changed. */
  const [couponList, setCouponList] = useState<{ data?: VisitCoupons; error?: unknown }>({});
  const [couponAttempt, setCouponAttempt] = useState(0);
  const coupons = couponList.data;

  function visitError(e: unknown) {
    if (!api.signedIn) return onSessionEnded();
    setError(formFailure(e, tRef.current, retryRead));
  }

  async function retryRead() {
    if (changingVisit.current) return;
    changingVisit.current = true;
    setBusy(true);
    setError(null);
    try {
      await refresh();
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  async function refresh() {
    try {
      const fresh = await withNetworkTimeout(api.appointment(visitId));
      setVisit(fresh);
      if (
        fresh.start !== visit.start ||
        fresh.status !== visit.status ||
        fresh.canChange !== visit.canChange
      )
        props.onChanged(fresh);
    } catch (e) {
      visitError(e);
    }
  }

  const opened = useEffectEvent((fresh: ClientAppointment) => {
    // The visit may have changed elsewhere since the list was cached.
    const listed = props.visit;
    if (
      !details &&
      (listed.start !== fresh.start ||
        listed.status !== fresh.status ||
        listed.canChange !== fresh.canChange)
    ) {
      props.onChanged(fresh);
    }
    setVisit((current) => current ?? fresh);
  });

  const openingFailed = useEffectEvent((e: unknown) => {
    if (!api.signedIn) return onSessionEnded();
    if (details) return; // A later mutation already supplied authoritative details.
    visitError(e);
    // The list snapshot still supports the secondary cards when revalidation fails.
    setVisit((current) => current ?? props.visit);
  });

  useEffect(() => {
    let live = true;
    withNetworkTimeout(api.appointment(visitId)).then(
      (fresh) => {
        // A completed move or cancellation takes precedence over a slow opening request.
        if (live) opened(fresh);
      },
      (e: unknown) => {
        if (live) openingFailed(e);
      },
    );
    return () => {
      live = false;
    };
  }, [api, visitId]);

  /** Task 411: "Udostępnij wizytę" — when and where, with the route, for a friend or family. */
  const [shareInfo, setShareInfo] = useState('');
  const sharing = useRef(false);
  const [shareBusy, setShareBusy] = useState(false);
  async function shareVisit() {
    if (sharing.current) return;
    sharing.current = true;
    setShareBusy(true);
    setShareInfo('');
    try {
      const content = visitShareMessage(
        t.visit.shareText,
        {
          service: visit.service.name,
          staff: visit.staff.displayName,
          day: formatDay(visit.date, locale),
          time: visit.time,
          salon: visit.salon.name,
          address: salonAddress(visit.salon),
        },
        directionsUrl(visit.salon, 'web'),
      );
      const result = await shareSalon(content, shareTools(), 'message');
      setShareInfo(
        result === 'copied' ? t.visit.shareCopied : result === 'failed' ? t.visit.shareFailed : '',
      );
    } finally {
      sharing.current = false;
      setShareBusy(false);
    }
  }

  // Android "back" closes the card instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (changingVisit.current) return true;
      if (delivery) setDelivery(null);
      else if (moving) setMoving(false);
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, moving, delivery]);

  // Free times of the same specialist, from today in the salon's time zone.
  const loadSlots = useCallback(
    async (target: ClientAppointment): Promise<void> => {
      if (loadingSlots.current) return;
      loadingSlots.current = true;
      setSlotFailure(null);
      setSlots(null);
      setPending(null);
      try {
        const res = await withNetworkTimeout(api.freeTimes(target, todayIn(target.timezone)));
        setSlots(res.slots);
      } catch (e) {
        setSlots([]);
        setSlotFailure(formFailure(e, tRef.current, () => void loadSlots(target)));
      } finally {
        loadingSlots.current = false;
      }
    },
    [api],
  );

  const initialMove = useRef(props.initialAction === 'move');
  useEffect(() => {
    if (!details || !initialMove.current) return;
    initialMove.current = false;
    if (visitActions(details).move) {
      setMoving(true);
      void loadSlots(details);
    }
  }, [details, loadSlots]);

  function startMoving() {
    setChangeFailure(null);
    setMoveError('');
    setMoving(true);
    setAsking(false);
    setError(null);
    setDone('');
    void loadSlots(visit);
  }

  function visitChanged(updated: ClientAppointment) {
    setVisit(updated);
    props.onChanged(updated);
  }

  function handleChangeFailure(e: unknown, action: 'cancel' | 'move') {
    const retry = visitChangeRetry(e);
    if (retry) {
      if (action === 'cancel') invalidateProductLists(api);
      props.onChanged();
      setChangeFailure(retry);
      return true;
    }
    if (e instanceof ApiError && e.code === 'TOO_LATE_TO_CHANGE') {
      visitChanged({ ...visit, canChange: false });
      setLateAction(action);
      setMoving(false);
      setAsking(false);
      setPending(null);
      return true;
    }
    return false;
  }

  async function move(slot: Slot) {
    if (changingVisit.current || busy) return;
    changingVisit.current = true;
    setChangeFailure(null);
    setBusy(true);
    setError(null);
    try {
      if (moveKeyRef.current?.start !== slot.start) {
        moveKeyRef.current = { start: slot.start, key: newRequestKey() };
      }
      visitChanged(
        await withNetworkTimeout(api.reschedule(visitId, slot.start, moveKeyRef.current.key)),
      );
      moveKeyRef.current = null;
      setPending(null);
      setMoving(false);
      setDone(t.visit.moved);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      if (handleChangeFailure(e, 'move')) return;
      setPending(null);
      setMoveError(errorText(e, t));
      moveKeyRef.current = null;
      // Someone took the time meanwhile: show what is free now.
      await loadSlots(visit);
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  const couponsOpen = details?.status === 'confirmed' && details.canChange;
  useEffect(() => {
    if (!couponsOpen) return;
    let live = true;
    setCouponList({});
    withNetworkTimeout(api.visitCoupons(visitId)).then(
      (data) => {
        if (live) setCouponList({ data });
      },
      (error: unknown) => {
        if (live) setCouponList({ error });
      },
    );
    return () => {
      live = false;
    };
  }, [api, visitId, couponsOpen, visit.discountGrosze, couponAttempt]);

  async function changeCoupon(id: string, apply: boolean) {
    if (changingVisit.current || busy) return;
    changingVisit.current = true;
    setBusy(true);
    setError(null);
    setDone('');
    try {
      visitChanged(
        await withNetworkTimeout(apply ? api.useCoupon(visitId, id) : api.dropCoupon(visitId, id)),
      );
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      try {
        const fresh = await withNetworkTimeout(api.appointment(visitId));
        visitChanged(fresh);
        if (fresh.discountGrosze === visit.discountGrosze) setCouponAttempt((n) => n + 1);
        const changed = apply
          ? fresh.discountGrosze > visit.discountGrosze
          : fresh.discountGrosze < visit.discountGrosze;
        if (changed && fresh.coupons.some((c) => c.id === id) === apply) return;
        setError(formFailure(e, t, () => void changeCoupon(id, apply)));
      } catch (readError) {
        visitError(readError);
      }
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  async function cancel() {
    if (changingVisit.current || busy) return;
    changingVisit.current = true;
    setChangeFailure(null);
    setBusy(true);
    setError(null);
    try {
      const cancelled = await withNetworkTimeout(
        api.cancel(visit.id, (keyRef.current ??= newRequestKey())),
      );
      invalidateProductLists(api);
      visitChanged(cancelled);
      setAsking(false);
      setDone(t.visit.cancelled);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      if (handleChangeFailure(e, 'cancel')) return;
      setAsking(false);
      setError({ message: errorText(e, t) });
      keyRef.current = null;
      await refresh();
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  /** Task 80: change the wishes until the visit starts. */
  async function saveWishes(wishes: VisitWishes) {
    if (changingVisit.current || busy || !asksWishes(visit.wishQuestions)) return;
    changingVisit.current = true;
    setWishFailure(null);
    setInvalidWish(undefined);
    setBusy(true);
    setError(null);
    setDone('');
    try {
      const saved = await withNetworkTimeout(
        api.updateWishes(visit.id, wishesToSend(wishes, visit.wishQuestions)),
      );
      visitChanged(saved);
      setWishEdits({});
      setDone(t.wishStep.saved);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      const field = validationField(e, wishFields);
      if (field) setInvalidWish(field);
      else setWishFailure(formFailure(e, t, () => void saveWishes(wishes)));
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  const changeMessage = changeFailure === 'pending' ? t.loading : t.error.network;
  const v = t.visit;
  const day = formatDay(visit.date, locale);
  const actions = visitActions(visit);
  const again = visit.bookAgain;
  const address = salonAddress(visit.salon);
  const faded = visit.status === 'cancelled' || visit.status === 'expired';
  const days = useMemo(
    () =>
      slotsByDay(slots ?? [], { start: visit.start }).map((d) => ({
        ...d,
        chip: dayChip(d.date, locale),
        label: formatDay(d.date, locale),
      })),
    [slots, visit.start, locale],
  );
  const selectDay = useCallback((date: string) => {
    setChangeFailure(null);
    setMoveError('');
    setPickedDay(date);
    setPending(null);
  }, []);
  const selectSlot = useCallback((slot: Slot) => {
    setChangeFailure(null);
    setMoveError('');
    setPending(slot);
  }, []);
  const activeDay = days.find((d) => d.date === pickedDay) ?? days[0];
  const showReview =
    details?.status === 'completed' ||
    (details?.status === 'confirmed' &&
      !details.awaitingApproval &&
      Date.parse(details.end) <= Date.now());

  const review = showReview ? (
    <ReviewCard
      onSessionEnded={onSessionEnded}
      key={visit.id}
      api={api}
      t={t}
      locale={locale}
      visitId={visit.id}
      staffName={visit.staff.displayName}
    />
  ) : null;
  const drink = visitDrink(visit, t);
  const rebook = again ? (
    <>
      <Button
        label={visitLabels[locale].again}
        a11yLabel={v.bookAgain}
        onPress={() =>
          props.onBook(again.slug, visit.salon.name, {
            serviceId: again.serviceId,
            staffId: again.staffId,
          })
        }
      />
      <Text style={[styles.small, large && { lineHeight: undefined }]}>{v.bookAgainHint}</Text>
    </>
  ) : null;

  if (delivery)
    return (
      <ShippingCheckout
        api={api}
        signedIn
        t={t}
        locale={locale}
        offer={delivery.offer}
        productName={delivery.productName}
        onBack={() => setDelivery(null)}
        onDone={() => setDelivery(null)}
        doneLabel={bookingProductsWords[locale].back}
      />
    );

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.screen}
    >
      <View style={styles.top}>
        <Button kind="link" label={v.back} disabled={busy} onPress={onBack} />
      </View>
      <Card>
        <Heading>{visit.service.name}</Heading>
        <View style={[styles.when, large && { flexDirection: 'column', alignItems: 'flex-start' }]}>
          <Text style={[styles.day, faded && styles.faded]}>
            {day}, {fill(v.at, { time: visit.time })}
          </Text>
          <Text
            style={[
              styles.badge,
              visit.status === 'confirmed' && styles.badgeOk,
              (visit.status === 'cancelled' || visit.status === 'no_show') && styles.badgeOff,
            ]}
          >
            {visit.awaitingApproval ? `⏳ ${t.visits.waiting}` : t.visits.status[visit.status]}
          </Text>
        </View>

        <Text style={styles.salon}>{visit.salon.name}</Text>
        <Row label={v.staff} value={visit.staff.displayName} />
        {address ? <Text style={mutedStyle}>{address}</Text> : null}
        {drink ? <Text style={styles.value}>{drink}</Text> : null}
      </Card>
      {/* Task Q3 (screen C): what the specialist used — put aside for the next visit. */}
      {details?.status === 'completed' ? (
        <CompletedVisitProducts
          key={`used-${visit.id}`}
          api={api}
          t={t}
          locale={locale}
          visitId={visit.id}
          salon={visit.salon}
          onDelivery={(offer, productName) => setDelivery({ offer, productName })}
          onBookNext={(preset) => props.onBook(visit.salon.slug, visit.salon.name, preset)}
        />
      ) : null}
      {visit.awaitingApproval ? <Text style={styles.value}>{t.visit.waitingLead}</Text> : null}
      {done ? (
        <Text role="status" style={styles.done}>
          {done}
        </Text>
      ) : null}
      <FormFeedback failure={error} retryLabel={t.retry} busy={busy} />

      {props.initialAction === 'review' && review}

      {actions.cancel ? (
        <Text style={mutedStyle}>
          {fill(v.changeUntil, {
            when: formatMoment(visit.changeableUntil, visit.timezone, locale),
          })}
        </Text>
      ) : null}
      {lateAction ? (
        <View style={{ gap: 8 }}>
          <Button
            kind="secondary"
            label={v[lateAction]}
            disabled
            onPress={lateAction === 'cancel' ? cancel : startMoving}
          />
          <ErrorText>{v.tooLate}</ErrorText>
        </View>
      ) : actions.tooLate ? (
        <Text style={mutedStyle}>{v.tooLateHint}</Text>
      ) : null}

      {actions.move && !moving && !asking ? (
        <Button kind="secondary" label={v.move} onPress={startMoving} />
      ) : null}
      {actions.move && moving ? (
        <View role="region" aria-label={v.moveTitle} style={styles.move}>
          <Text role="heading" aria-level={2} style={styles.moveTitle}>
            {v.moveTitle}
          </Text>
          <Text style={mutedStyle}>{fill(v.moveLead, { staff: visit.staff.displayName })}</Text>
          {moveError ? <ErrorText>{moveError}</ErrorText> : null}
          {slots === null ? (
            <Text role="status" style={mutedStyle}>
              {v.loadingSlots}
            </Text>
          ) : slotFailure ? (
            <FormFeedback failure={slotFailure} retryLabel={t.retry} />
          ) : days.length === 0 ? (
            <Text style={mutedStyle}>{v.noSlots}</Text>
          ) : (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.days}
              >
                {days.map((d) => (
                  <MoveDay key={d.date} d={d} on={d === activeDay} busy={busy} select={selectDay} />
                ))}
              </ScrollView>
              <View style={styles.times}>
                {(activeDay?.slots ?? []).map((slot) => (
                  <MoveTime
                    key={slot.start}
                    slot={slot}
                    pressed={pending?.start === slot.start}
                    busy={busy}
                    select={selectSlot}
                  />
                ))}
              </View>
            </>
          )}
          {pending ? (
            <View role="alertdialog" aria-label={v.move} style={[styles.ask, styles.askMove]}>
              <Text style={styles.askText}>
                {fill(v.moveAsk, { day: formatDay(pending.date, locale), time: pending.time })}
              </Text>
              <FormFeedback
                failure={
                  changeFailure ? { message: changeMessage, retry: () => void move(pending) } : null
                }
                retryLabel={t.retry}
                busy={busy}
              />
              <View style={styles.askButtons}>
                <View style={large ? { width: '100%' } : styles.askButton}>
                  <Button
                    kind="secondary"
                    label={v.moveNo}
                    disabled={busy}
                    onPress={() => setPending(null)}
                  />
                </View>
                <View style={large ? { width: '100%' } : styles.askButton}>
                  <Button label={v.moveYes} busy={busy} onPress={() => void move(pending)} />
                </View>
              </View>
            </View>
          ) : null}
          <Button
            kind="link"
            label={v.moveClose}
            disabled={busy}
            onPress={() => {
              setMoving(false);
              setPending(null);
            }}
          />
        </View>
      ) : null}

      {actions.cancel && !asking && !moving ? (
        <Button
          kind="secondary"
          label={v.cancel}
          onPress={() => {
            setChangeFailure(null);
            setAsking(true);
          }}
        />
      ) : null}
      {actions.cancel && asking ? (
        <View role="alertdialog" aria-label={v.cancel} style={styles.ask}>
          <Text style={styles.askText}>{fill(v.cancelAsk, { day, time: visit.time })}</Text>
          <FormFeedback
            failure={changeFailure ? { message: changeMessage, retry: () => void cancel() } : null}
            retryLabel={t.retry}
            busy={busy}
          />
          <View style={styles.askButtons}>
            <View style={large ? { width: '100%' } : styles.askButton}>
              <Button
                kind="secondary"
                label={v.cancelNo}
                disabled={busy}
                onPress={() => setAsking(false)}
              />
            </View>
            <View style={large ? { width: '100%' } : styles.askButton}>
              <Button label={v.cancelYes} busy={busy} onPress={() => void cancel()} />
            </View>
          </View>
        </View>
      ) : null}

      <Card>
        <Row label={v.duration} value={`${visit.service.durationMinutes} ${t.visits.minutes}`} />
        <Row
          label={v.price}
          value={formatPrice(visit.service.priceGrosze, visit.currency, locale)}
        />
        {visit.coupons.map((c) => (
          <Row
            key={c.id}
            label={`${v.couponUsed}: ${c.name}`}
            value={`−${formatPrice(c.discountGrosze, visit.currency, locale)}`}
          />
        ))}
        {visit.discountGrosze > 0 ||
        (visit.reservedBonusGrosze ?? 0) > 0 ||
        (visit.paidBonusGrosze ?? 0) > 0 ? (
          <Row
            label={v.toPay}
            value={formatPrice(
              Math.max(
                0,
                visit.service.priceGrosze -
                  visit.discountGrosze -
                  (visit.reservedBonusGrosze ?? 0) -
                  (visit.paidBonusGrosze ?? 0),
              ),
              visit.currency,
              locale,
            )}
          />
        ) : null}
        {(visit.status === 'confirmed' || visit.status === 'completed') && (
          <VisitPointsHint
            large={large}
            key={visit.salon.slug}
            api={api}
            slug={visit.salon.slug}
            t={t}
          />
        )}
      </Card>

      {details && (details.status === 'confirmed' || details.status === 'completed') && (
        <VisitBonus
          key={details.id + '-' + details.discountGrosze}
          api={api}
          locale={locale}
          t={t}
          quoted={details.availableBonusGrosze ?? 0}
          selected={details.reservedBonusGrosze ?? 0}
          paid={details.paidBonusGrosze}
          disabled={details.status !== 'confirmed' || Date.parse(details.start) <= Date.now()}
          onSessionEnded={onSessionEnded}
          onSelect={async (amount, retry) =>
            visitChanged(await selectVisitBonus(api, details, amount, retry))
          }
        />
      )}
      {/* Task Q3: products put aside for the visit, picked up and paid at the salon. */}
      {details && details.status !== 'cancelled' ? (
        <VisitProductsCard
          api={api}
          t={t}
          locale={locale}
          visitId={visit.id}
          completed={details.status === 'completed'}
        />
      ) : null}

      {props.initialAction !== 'review' && review}
      {visit.status === 'completed' && rebook}

      {visit.canChangeWishes && asksWishes(visit.wishQuestions) ? (
        <View style={{ gap: 8 }}>
          <WishesPicker
            t={t}
            questions={visit.wishQuestions}
            value={wishDraft}
            invalid={invalidWish}
            onChange={(wishes) => {
              if (busy) return;
              const changes = Object.fromEntries(
                wishFields
                  .filter((field) => wishes[field] !== wishDraft[field])
                  .map((field) => [field, wishes[field]]),
              );
              setWishEdits((current) => ({ ...current, ...changes }));
              setInvalidWish(undefined);
              setWishFailure(null);
            }}
          />
          <Button
            kind="secondary"
            label={t.wishStep.save}
            busy={busy}
            onPress={() => void saveWishes(wishDraft)}
          />
          <FormFeedback failure={wishFailure} retryLabel={t.retry} busy={busy} />
        </View>
      ) : null}

      <VisitPhotos t={t} api={api} locale={locale} visit={visit} />

      {couponsOpen &&
      ('error' in couponList || coupons?.applied.length || coupons?.available.length) ? (
        <View role="region" aria-label={v.coupons} style={styles.move}>
          <Text role="heading" aria-level={2} style={styles.moveTitle}>
            {v.coupons}
          </Text>
          {'error' in couponList ? (
            <FormFeedback
              failure={{
                message: errorText(couponList.error, t),
                retry: () => setCouponAttempt((n) => n + 1),
              }}
              retryLabel={t.retry}
            />
          ) : null}
          {coupons?.applied.map((c) => (
            <View key={c.id} style={[styles.couponRow, large && styles.stacked]}>
              <Text style={styles.couponName}>✓ {c.name}</Text>
              <Button
                kind="link"
                label={v.couponRemove}
                disabled={busy}
                onPress={() => void changeCoupon(c.id, false)}
              />
            </View>
          ))}
          {coupons?.available.length ? <Text style={mutedStyle}>{v.couponsHint}</Text> : null}
          {coupons?.available.map((c) => (
            <View key={c.id} style={[styles.couponRow, large && styles.stacked]}>
              <Text style={styles.couponName}>
                {c.name}
                {c.problem ? <Text style={mutedStyle}> · {v.couponProblem[c.problem]}</Text> : null}
              </Text>
              {c.problem ? null : (
                <Button
                  kind="secondary"
                  label={`${v.couponUse}${
                    c.discountGrosze !== null
                      ? ` −${formatPrice(c.discountGrosze, visit.currency, locale)}`
                      : ''
                  }`}
                  disabled={busy}
                  onPress={() => void changeCoupon(c.id, true)}
                />
              )}
            </View>
          ))}
        </View>
      ) : null}

      {/* Task Q3: a cancelled visit had products waiting — book a new time, they come along. */}
      {details?.status === 'cancelled' && again ? (
        <MoveProductsCard
          key={`move-${visit.id}`}
          api={api}
          t={t}
          locale={locale}
          visitId={visit.id}
          serviceId={again.serviceId}
          staffId={again.staffId}
          emptyAction={rebook}
          onBook={(preset) => props.onBook(again.slug, visit.salon.name, preset)}
        />
      ) : null}

      {visit.status === 'confirmed' && !moving ? (
        <VisitLinkButton
          label={v.addToCalendar}
          success={visitCopy[locale].calendarOpened}
          missingError={missingCalendarLink[locale]}
          retry={t.retry}
          openError={visitCopy[locale].openLinkError}
          disabled={busy}
          getUrl={async () => (await withNetworkTimeout(api.calendarLink(visit.id)))?.url}
          requestError={(cause) => {
            if (!api.signedIn) onSessionEnded();
            return errorText(cause, t);
          }}
        />
      ) : null}
      {visit.salon.phone ? (
        <Button
          kind="secondary"
          label={`${v.callSalon} ${visit.salon.phone}`}
          onPress={() => void Linking.openURL(`tel:${visit.salon.phone}`)}
        />
      ) : null}
      {visit.status === 'confirmed' && !moving ? (
        <Button
          kind="secondary"
          label={v.share}
          busy={shareBusy}
          onPress={() => void shareVisit()}
        />
      ) : null}
      {shareInfo ? (
        <Text role="status" style={mutedStyle}>
          {shareInfo}
        </Text>
      ) : null}
      {visit.status === 'confirmed' ? (
        <VisitLinkButton
          label={v.directions}
          success={visitCopy[locale].directionsOpened}
          retry={t.retry}
          openError={visitCopy[locale].openLinkError}
          getUrl={() => directionsUrl(visit.salon, Platform.OS)}
        />
      ) : null}
      {visit.status !== 'cancelled' && visit.status !== 'completed' ? rebook : null}
    </ScrollView>
  );
}

const MoveDay = memo(function MoveDay({
  d,
  on,
  busy,
  select,
}: {
  d: { date: string; chip: ReturnType<typeof dayChip>; label: string };
  on: boolean;
  busy: boolean;
  select: (date: string) => void;
}) {
  const { chip } = d;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={d.label}
      accessibilityState={{ selected: on, disabled: busy }}
      aria-pressed={on}
      disabled={busy}
      onPress={() => select(d.date)}
      style={[styles.dayChip, on && styles.dayChipOn]}
    >
      <Text style={[styles.dayWeek, on && styles.onText]}>{chip.weekday}</Text>
      <Text style={[styles.dayNumber, on && styles.onText]}>{chip.day}</Text>
    </Pressable>
  );
});

const MoveTime = memo(function MoveTime({
  slot,
  pressed,
  busy,
  select,
}: {
  slot: Slot;
  pressed: boolean;
  busy: boolean;
  select: (slot: Slot) => void;
}) {
  return <Chip label={slot.time} pressed={pressed} disabled={busy} onPress={() => select(slot)} />;
});

export function VisitPointsHint({
  api,
  slug,
  t,
  large,
}: {
  api: ClientApi;
  slug: string;
  t: Dictionary;
  large?: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    withNetworkTimeout(api.salon(slug)).then(
      (salon) => {
        if (live) setEnabled(salon.loyaltyEnabled === true);
      },
      () => {
        // The optional hint can stay hidden when salon details are unavailable.
      },
    );
    return () => {
      live = false;
    };
  }, [api, slug]);
  return enabled ? (
    <Text style={[styles.muted, large && { lineHeight: undefined }]}>{t.bonuses.appOnly}</Text>
  ) : null;
}

function Row({ label, value }: { label: string; value: string }) {
  const large = useLargeText();
  return (
    <View style={[styles.row, large && styles.stacked]}>
      <Text style={[styles.muted, large && { lineHeight: undefined }, { maxWidth: '100%' }]}>
        {label}
      </Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  top: { alignItems: 'flex-start', marginLeft: -8 },
  when: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  day: { maxWidth: '100%', fontSize: 18, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  faded: { color: colors.muted, textDecorationLine: 'line-through' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  label: { color: colors.muted, fontSize: 13 },
  salon: { fontSize: 16, fontWeight: '600', color: colors.ink },
  value: { maxWidth: '100%', fontSize: 15, fontWeight: '600', color: colors.ink },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingVertical: 4,
    gap: 12,
  },
  done: { color: colors.success, fontSize: 15, fontWeight: '600' },
  ask: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.danger,
    padding: 16,
    gap: 12,
  },
  askText: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  askButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  askButton: { flexGrow: 1, flexBasis: 140 },
  askMove: { borderColor: colors.ink },
  move: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 12,
  },
  moveTitle: { fontSize: 18, fontWeight: '700', color: colors.ink },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  couponRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  couponName: { fontSize: 15, color: colors.ink, flexShrink: 1 },
  days: { gap: 8, paddingVertical: 2 },
  dayChip: {
    minWidth: 56,
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  dayChipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  dayWeek: { fontSize: 12, color: colors.muted, textTransform: 'capitalize' },
  dayNumber: { fontSize: 18, fontWeight: '700', color: colors.ink },
  onText: { color: colors.card },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badge: {
    maxWidth: '100%',
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  badgeOk: {
    color: colors.success,
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
  },
  badgeOff: { color: colors.danger, borderColor: colors.dangerBorder },
});
