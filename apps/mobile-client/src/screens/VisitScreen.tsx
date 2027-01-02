import { visitStaffName } from './visitCardWords';
import { useLargeText } from './useLargeText';
import { selectVisitBonus, VisitBonus } from './booking/VisitBonus';
import { ShippingCheckout } from './ShippingCheckout';
import { bookingProductsWords } from './bookingProductsWords';
import { FormFeedback } from '../FormFeedback';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Linking, ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientAppointment,
  type Locale,
  type ShopOffer,
  type VisitCoupons,
} from '../api';
import type { BookingPreset } from '../booking';
import {
  errorText,
  formFailure,
  validationField,
  wishFields,
  type FormFailure,
  type WishField,
} from '../errors';
import { formatDay, formatPrice, parseInstant, salonAddress, visitActions } from '../format';
import type { BoughtAgain } from '../buyAgain';
import { fill, type Dictionary } from '../i18n';
import { directionsUrl } from '../salon';
import { shareSalon, visitShareMessage } from '../share';
import { shareTools } from './shareTools';
import { Button, Card, colors, Heading } from '../ui';
import { VisitPhotos } from '../WishPhotosPicker';
import { ReviewCard } from '../ReviewCard';
import { CompletedVisitCard } from './CompletedVisitCard';
import { RebookTimes } from './RebookTimes';
import { CancelVisit, MoveVisit, useVisitChanges } from './visitChanges';
import { ShareIconButton, UpcomingVisitCard } from './UpcomingVisitCard';
import { PaidFromWallet, PaymentRow, VisitPayment, VisitReceipt } from './VisitPayment';
import { VisitQuickActions } from './VisitQuickActions';
import { WishesPage, WishesRow } from './VisitWishes';
import { VisitProductsCard, CompletedVisitProducts } from './VisitProductsCard';
import { PicksCard } from './PicksCard';
import { MoveProductsCard } from './MoveProductsCard';
import {
  asksWishes,
  wishesChanged,
  wishesSummary,
  wishesToSend,
  type VisitWishes,
} from '../wishes';
import { visitDue } from '../visitDue';
import { formatPhone } from '../phone';
import { clockText } from '../us';
import { themedStyles } from '../theme';
import { useVisitMemory } from '../useVisitMemory';
import { noConnection, visitMemory } from '../visitMemory';
import { OfflineVisit } from './OfflineVisit';

export { visitChangeRetry } from './visitChanges';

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
  lt: {
    rate: 'Įvertinti vizitą',
    again: 'Rezervuoti vėl',
  },
  de: {
    rate: 'Termin bewerten',
    again: 'Erneut buchen',
  },
  fr: {
    rate: 'Noter le rendez-vous',
    again: 'Réserver à nouveau',
  },
  es: {
    rate: 'Valorar la cita',
    again: 'Reservar otra vez',
  },
  it: {
    rate: 'Valuta l’appuntamento',
    again: 'Prenota di nuovo',
  },
  pt: {
    rate: 'Avaliar a marcação',
    again: 'Marcar novamente',
  },
  lv: { rate: 'Novērtēt vizīti', again: 'Rezervēt vēlreiz' },
  et: {
    rate: 'Hinda visiiti',
    again: 'Broneeri uuesti',
  },
  cs: {
    rate: 'Ohodnotit návštěvu',
    again: 'Rezervovat znovu',
  },
  sk: {
    rate: 'Ohodnotiť návštevu',
    again: 'Rezervovať znova',
  },
  nl: { rate: 'Afspraak beoordelen', again: 'Opnieuw boeken' },
  ro: {
    rate: 'Evaluează programarea',
    again: 'Rezervă din nou',
  },
  bg: {
    rate: 'Оценете посещението',
    again: 'Запазете отново',
  },
  hr: { rate: 'Ocijeni termin', again: 'Rezerviraj ponovno' },
  sl: { rate: 'Oceni termin', again: 'Rezerviraj znova' },
  da: { rate: 'Bedøm besøget', again: 'Book igen' },
  sv: {
    rate: 'Betygsätt besöket',
    again: 'Boka igen',
  },
  fi: {
    rate: 'Arvostele käynti',
    again: 'Varaa uudelleen',
  },
  el: {
    rate: 'Αξιολόγηση',
    again: 'Νέα κράτηση',
  },
  hu: {
    rate: 'Látogatás értékelése',
    again: 'Új foglalás',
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

/**
 * One visit. Still ahead: when and where with the two changes, the payment with its switches,
 * the wishes and the products. Past or cancelled: what it was, and booking again.
 */
type VisitScreenProps = {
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
  /** Opens the Market basket with these products. */
  onBuyAgain?: (products: BoughtAgain) => void;
};

export function VisitScreen(props: VisitScreenProps) {
  const { api, visit } = props;
  const { visits, offline, readAt } = useVisitMemory(api);
  // Only a visit that could not be opened gives way to the phone's copy: a connection lost later
  // must not take away what the client is typing.
  const [unread, setUnread] = useState(offline);
  if (unread && !offline) setUnread(false);
  const copy = unread && offline ? visits?.find((saved) => saved.id === visit.id) : undefined;
  if (copy)
    return (
      <OfflineVisit
        api={api}
        t={props.t}
        locale={props.locale}
        visit={copy}
        readAt={readAt}
        onBack={props.onBack}
        onSessionEnded={props.onSessionEnded}
      />
    );
  return (
    <VisitDetails
      key={JSON.stringify([api.sessionId, visit.id])}
      {...props}
      onUnread={() => setUnread(true)}
    />
  );
}

function VisitDetails(props: VisitScreenProps & { onUnread: () => void }) {
  const large = useLargeText();
  const mutedStyle = [styles.muted, large && { lineHeight: undefined }];
  const { api, t, locale, onBack, onSessionEnded } = props;
  const [details, setVisit] = useState<ClientAppointment | null>(null);
  const currentVisit = details ?? props.visit;
  const displayName = visitStaffName(currentVisit.staff.displayName, locale);
  const visit =
    displayName === currentVisit.staff.displayName
      ? currentVisit
      : { ...currentVisit, staff: { ...currentVisit.staff, displayName } };
  const visitId = visit.id;
  const [wishFailure, setWishFailure] = useState<FormFailure | null>(null);
  const [invalidWish, setInvalidWish] = useState<WishField>();
  // Keep only fields edited on this screen. Untouched wishes follow the refreshed appointment.
  const [wishEdits, setWishEdits] = useState<Partial<VisitWishes>>({});
  const wishDraft = { ...visit.wishes, ...wishEdits };
  // A late read can remove all questions while the client is typing.
  const [wishSource, setWishSource] = useState<ClientAppointment | null>(null);
  const [productsGrosze, setProductsGrosze] = useState(0);
  const [productsTaxed, setProductsTaxed] = useState(false);
  const productsTotal = useCallback(
    (grosze: number, taxed = false) => {
      setProductsGrosze(grosze);
      setProductsTaxed(taxed);
      visitMemory(api)?.products(visitId, grosze);
    },
    [api, visitId],
  );

  const [delivery, setDelivery] = useState<{ offer: ShopOffer; productName: string } | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const changes = useVisitChanges({
    client: api,
    api,
    visit,
    t,
    onVisit: visitChanged,
    onUncertain: () => props.onChanged(),
    sessionEnded: () => {
      if (api.signedIn) return false;
      onSessionEnded();
      return true;
    },
    refresh,
  });
  const { changing: changingVisit, busy, setBusy, error, setError, done, setDone } = changes;
  const { moving, setMoving, asking, startMoving } = changes;
  /** My coupons for this visit (task 10d): loaded while the visit can still be changed. */
  const [couponList, setCouponList] = useState<{
    data?: VisitCoupons;
    error?: unknown;
    ready: boolean;
  }>({ ready: false });
  const [couponAttempt, setCouponAttempt] = useState(0);
  const [turning, setTurning] = useState<{ id: string; on: boolean } | null>(null);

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

  function notifyListIfChanged(previous: ClientAppointment, fresh: ClientAppointment) {
    if (
      previous.start !== fresh.start ||
      previous.end !== fresh.end ||
      previous.status !== fresh.status ||
      previous.canChange !== fresh.canChange ||
      previous.awaitingApproval !== fresh.awaitingApproval ||
      previous.staff.id !== fresh.staff.id ||
      previous.staff.displayName !== fresh.staff.displayName ||
      previous.service.id !== fresh.service.id ||
      previous.service.name !== fresh.service.name ||
      previous.salon.name !== fresh.salon.name
    ) {
      props.onChanged(fresh);
    }
  }

  async function refresh() {
    try {
      const fresh = await withNetworkTimeout(api.appointment(visitId));
      setVisit(fresh);
      notifyListIfChanged(currentVisit, fresh);
    } catch (e) {
      visitError(e);
    }
  }

  const opened = useEffectEvent((fresh: ClientAppointment) => {
    // The visit may have changed elsewhere since the list was cached.
    if (!details) notifyListIfChanged(props.visit, fresh);
    setVisit((current) => current ?? fresh);
  });

  const openingFailed = useEffectEvent((e: unknown) => {
    if (!api.signedIn) return onSessionEnded();
    if (details) return; // A later mutation already supplied authoritative details.
    if (noConnection(e)) {
      visitMemory(api)?.failed(e);
      props.onUnread();
    }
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
  const day = formatDay(visit.date, locale, visit.timezone);
  const time = clockText(visit.time, locale, visit.timezone);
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
          day,
          time,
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
    // The page of wishes answers for itself: it may have unsaved answers.
    if (wishSource) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (changingVisit.current) return true;
      if (delivery) setDelivery(null);
      else if (moving) setMoving(false);
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, moving, setMoving, changingVisit, delivery, wishSource]);

  const initialMove = useRef(props.initialAction === 'move');
  const beginInitialMove = useEffectEvent(startMoving);
  useEffect(() => {
    if (!details || !initialMove.current) return;
    initialMove.current = false;
    if (visitActions(details).move) {
      beginInitialMove();
    }
  }, [details]);

  function visitChanged(updated: ClientAppointment) {
    setVisit(updated);
    props.onChanged(updated);
  }

  const couponsOpen = details?.status === 'confirmed' && details.canChange;
  useEffect(() => {
    if (!couponsOpen) return;
    let live = true;
    // The rows stay on screen while the list is read again after a change.
    setCouponList((list) => ({ data: list.data, ready: false }));
    withNetworkTimeout(api.visitCoupons(visitId)).then(
      (data) => {
        if (live) setCouponList({ data, ready: true });
      },
      (error: unknown) => {
        if (live) setCouponList((list) => ({ data: list.data, error, ready: true }));
      },
    );
    return () => {
      live = false;
    };
  }, [api, visitId, couponsOpen, visit.discountGrosze, couponAttempt]);

  async function changeCoupon(id: string, apply: boolean) {
    if (changingVisit.current || busy) return;
    changingVisit.current = true;
    setTurning({ id, on: apply });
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
      setTurning(null);
      setBusy(false);
    }
  }

  /** Task 80: change the wishes until the visit starts. */
  async function saveWishes(wishes: VisitWishes) {
    if (!visit.canChangeWishes || changingVisit.current || busy || !asksWishes(visit.wishQuestions))
      return;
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
      setWishSource(null);
      setDone(t.wishStep.saved);
    } catch (e) {
      if (!api.signedIn) return onSessionEnded();
      if (e instanceof ApiError && e.code === 'TOO_LATE_TO_CHANGE') {
        setWishFailure({ message: t.visit.tooLate });
        try {
          const fresh = await withNetworkTimeout(api.appointment(visitId));
          if (fresh.id === visitId) {
            setVisit(fresh);
            notifyListIfChanged(visit, fresh);
          }
        } catch {
          // The rejected write is still definitive even if the latest status is unavailable.
          if (!api.signedIn) onSessionEnded();
        }
        return;
      }
      const field = validationField(e, wishFields);
      if (field) setInvalidWish(field);
      else setWishFailure(formFailure(e, t, () => void saveWishes(wishes)));
    } finally {
      changingVisit.current = false;
      setBusy(false);
    }
  }

  const v = t.visit;
  const confirmed = visit.status === 'confirmed';
  const finished = parseInstant(visit.end) <= Date.now();
  const again = visit.bookAgain;
  const address = salonAddress(visit.salon);
  const faded = visit.status === 'cancelled' || visit.status === 'expired';
  const completed = visit.status === 'completed';
  // The salon has not marked the visit yet; a completed one is rated on its own card.
  const showReview =
    details?.status === 'confirmed' &&
    !details.awaitingApproval &&
    Date.parse(details.end) <= Date.now();

  const review = showReview ? (
    <ReviewCard
      onSessionEnded={onSessionEnded}
      key={visit.id}
      api={api}
      t={t}
      locale={locale}
      visitId={visit.id}
      staffName={visit.staff.displayName}
      timeZone={visit.timezone}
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

  const wishes = wishesSummary(visit, t);
  const canAnswer = visit.canChangeWishes && asksWishes(visit.wishQuestions);
  if (wishSource) {
    const readOnly = !canAnswer;
    const updates = [
      wishSource.start !== visit.start && [day, time].join(' · '),
      wishSource.staff.id !== visit.staff.id && visit.staff.displayName,
      wishSource.service.id !== visit.service.id && visit.service.name,
      visit.wishes && wishesChanged(visit.wishes, wishSource.wishes) && (wishes || '—'),
    ]
      .filter(Boolean)
      .join('\n');
    const message =
      visit.status === 'cancelled'
        ? v.cancelled
        : visit.status === 'confirmed'
          ? v.tooLate
          : t.visits.status[visit.status];
    return (
      <WishesPage
        t={t}
        locale={locale}
        questions={readOnly ? wishSource.wishQuestions : visit.wishQuestions}
        updated={readOnly ? undefined : updates}
        value={wishDraft}
        changed={wishesChanged(wishDraft, visit.wishes)}
        busy={busy}
        invalid={invalidWish}
        failure={readOnly ? { message } : wishFailure}
        readOnly={readOnly}
        onChange={(next) => {
          if (busy) return;
          const edited = Object.fromEntries(
            wishFields
              .filter((field) => next[field] !== wishDraft[field])
              .map((field) => [field, next[field]]),
          );
          setWishEdits((current) => ({ ...current, ...edited }));
          setInvalidWish(undefined);
          setWishFailure(null);
        }}
        onSave={() => void saveWishes(wishDraft)}
        onClose={() => {
          setWishEdits({});
          setInvalidWish(undefined);
          setWishFailure(null);
          setWishSource(null);
        }}
      />
    );
  }

  // A paid visit says in one place what bonuses and vouchers paid (PaidFromWallet).
  const payment = details?.payment;
  const bonus = details &&
    !payment &&
    (details.status === 'confirmed' || details.status === 'completed') && (
      <VisitBonus
        key={details.id + '-' + details.discountGrosze}
        api={api}
        locale={locale}
        t={t}
        currency={details.currency}
        quoted={details.availableBonusGrosze ?? 0}
        selected={details.reservedBonusGrosze ?? 0}
        paid={details.paidBonusGrosze}
        disabled={busy || !confirmed || Date.parse(details.start) <= Date.now()}
        onSessionEnded={onSessionEnded}
        onSelect={async (amount, retry) => {
          // One change at a time: a coupon turned meanwhile would be refused by the server.
          if (changingVisit.current) return;
          changingVisit.current = true;
          setBusy(true);
          try {
            visitChanged(await selectVisitBonus(api, details, amount, retry));
          } finally {
            changingVisit.current = false;
            setBusy(false);
          }
        }}
        row={
          confirmed
            ? ({ amount, on, disabled, toggle, label }) => (
                <PaymentRow
                  label={label ?? t.bonuses.mine}
                  amount={`${on ? '−' : ''}${formatPrice(amount, visit.currency, locale)}`}
                  toggle={
                    toggle && Date.parse(details.start) > Date.now()
                      ? { on, disabled, onChange: toggle }
                      : undefined
                  }
                />
              )
            : undefined
        }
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
        {confirmed && !moving ? (
          <ShareIconButton label={v.share} busy={shareBusy} onPress={() => void shareVisit()} />
        ) : null}
      </View>
      {shareInfo ? (
        <Text role="status" style={mutedStyle}>
          {shareInfo}
        </Text>
      ) : null}
      {confirmed ? (
        <UpcomingVisitCard
          visit={visit}
          t={t}
          locale={locale}
          changes={changes}
          quickActions={
            <VisitQuickActions
              key={moving ? 'moving' : 'still'}
              api={api}
              t={t}
              locale={locale}
              visit={visit}
              calendar={!moving}
              disabled={busy}
              routeFirst={visitActions(visit).tooLate}
              onSessionEnded={onSessionEnded}
            />
          }
        />
      ) : completed ? (
        <CompletedVisitCard
          api={api}
          t={t}
          locale={locale}
          visit={visit}
          onSessionEnded={onSessionEnded}
        />
      ) : (
        <Card>
          <Heading>{visit.service.name}</Heading>
          <View
            style={[styles.when, large && { flexDirection: 'column', alignItems: 'flex-start' }]}
          >
            <Text style={[styles.day, faded && styles.faded]}>
              {day}, {fill(v.at, { time })}
            </Text>
            <Text
              style={[
                styles.badge,
                (visit.status === 'cancelled' || visit.status === 'no_show') && styles.badgeOff,
              ]}
            >
              {t.visits.status[visit.status]}
            </Text>
          </View>

          <Text style={styles.salon}>{visit.salon.name}</Text>
          <Row label={v.staff} value={visit.staff.displayName} />
          {address ? <Text style={mutedStyle}>{address}</Text> : null}
          {drink ? <Text style={styles.value}>{drink}</Text> : null}
        </Card>
      )}
      {completed ? (
        <RebookTimes
          api={api}
          t={t}
          locale={locale}
          visit={visit}
          title={visitLabels[locale].again}
          onBook={props.onBook}
        />
      ) : null}
      {/* Task Q3 (screen C): what the specialist used — put aside for the next visit. */}
      {details?.status === 'completed' ? (
        <CompletedVisitProducts
          key={`used-${visit.id}`}
          api={api}
          t={t}
          locale={locale}
          visitId={visit.id}
          salon={visit.salon}
          timeZone={visit.timezone}
          onDelivery={(offer, productName) => setDelivery({ offer, productName })}
          onBookNext={(preset) => props.onBook(visit.salon.slug, visit.salon.name, preset)}
        />
      ) : null}
      {details?.status === 'completed' ? (
        <PicksCard
          key={`picks-${visit.id}`}
          api={api}
          t={t}
          locale={locale}
          visit={visit}
          onBasket={props.onBuyAgain}
        />
      ) : null}
      {visit.awaitingApproval ? <Text style={styles.value}>{t.visit.waitingLead}</Text> : null}
      {done ? (
        <Text role="status" style={styles.done}>
          {done}
        </Text>
      ) : null}
      <FormFeedback failure={error} retryLabel={t.retry} busy={busy} />

      {review}

      {confirmed && visit.canChange && moving ? (
        <MoveVisit changes={changes} visit={visit} t={t} locale={locale} />
      ) : null}
      {confirmed && visit.canChange && asking ? (
        <CancelVisit changes={changes} visit={visit} t={t} locale={locale} />
      ) : null}

      {confirmed ? (
        <VisitPayment
          t={t}
          locale={locale}
          visit={visit}
          productsGrosze={productsGrosze}
          productsTaxed={productsTaxed}
          coupons={couponList.data}
          couponsOpen={Boolean(couponsOpen)}
          couponsReady={couponList.ready}
          couponFailure={
            couponsOpen && 'error' in couponList
              ? {
                  message: errorText(couponList.error, t),
                  retry: () => setCouponAttempt((n) => n + 1),
                }
              : null
          }
          turning={turning}
          busy={busy}
          onCoupon={(id, apply) => void changeCoupon(id, apply)}
          bonus={bonus}
        />
      ) : (
        <Card>
          {completed ? (
            <>
              <Text style={styles.salon}>{visit.salon.name}</Text>
              {address ? <Text style={mutedStyle}>{address}</Text> : null}
              <Row label={day} value={time} />
              <Row label={v.staff} value={visit.staff.displayName} />
              {drink ? <Text style={styles.value}>{drink}</Text> : null}
            </>
          ) : null}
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
          {visit.status !== 'cancelled' &&
          !payment?.vouchers.length &&
          !payment?.otherVouchersGrosze &&
          (visit.discountGrosze > 0 ||
            (visit.reservedBonusGrosze ?? 0) > 0 ||
            (visit.paidBonusGrosze ?? 0) > 0) ? (
            <Row label={v.toPay} value={formatPrice(visitDue(visit), visit.currency, locale)} />
          ) : null}
          {payment ? (
            <PaidFromWallet
              payment={payment}
              currency={visit.currency}
              locale={locale}
              earned={!completed}
            />
          ) : null}
          {visit.status === 'completed' && (
            <VisitPointsHint
              large={large}
              key={visit.salon.slug}
              api={api}
              slug={visit.salon.slug}
              t={t}
            />
          )}
        </Card>
      )}
      {visit.receipt ? (
        <VisitReceipt receipt={visit.receipt} currency={visit.currency} locale={locale} />
      ) : null}
      {confirmed ? null : bonus}

      {confirmed && (canAnswer || wishes) ? (
        <WishesRow
          locale={locale}
          summary={wishes}
          onPress={
            canAnswer
              ? () => {
                  setDone('');
                  setWishSource(visit);
                }
              : undefined
          }
        />
      ) : null}
      {/* Task Q3: products put aside for the visit, picked up and paid at the salon. */}
      {details && details.status !== 'cancelled' ? (
        <VisitProductsCard
          api={api}
          t={t}
          locale={locale}
          visitId={visit.id}
          salonSlug={visit.salon.slug}
          completed={details.status === 'completed'}
          onTotal={productsTotal}
        />
      ) : null}

      <VisitPhotos t={t} api={api} locale={locale} visit={visit} />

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

      {!confirmed && visit.salon.phone ? (
        <Button
          kind="secondary"
          label={`${v.callSalon} ${formatPhone(visit.salon.phone)}`}
          onPress={() => void Linking.openURL(`tel:${visit.salon.phone}`)}
        />
      ) : null}
      {visit.status !== 'cancelled' && visit.status !== 'completed' && (!confirmed || finished)
        ? rebook
        : null}
    </ScrollView>
  );
}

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

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 14 },
  top: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -8 },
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
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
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
  badgeOff: { color: colors.danger, borderColor: colors.dangerBorder },
}));
