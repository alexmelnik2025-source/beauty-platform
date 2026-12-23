import { VisitBonus } from './booking/VisitBonus';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { choiceLabel, filterLabel } from './clientAccessibility';
import { PhotoThumbnail, StaffPortfolio } from '../SalonPhotos';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { BackHandler, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  addDays,
  ApiError,
  newRequestKey,
  todayIn,
  type BookingConfirmed,
  ClientApi,
  type ClientPerson,
  type Hold,
  type Locale,
  type PublicLocation,
  type Slot,
  type SpokenLanguage,
} from '../api';
import {
  afterBookingError,
  BOOKING_DAYS,
  bookingStart,
  bookingProgress,
  checkContact,
  countdown,
  legalUrl,
  filterLanguages,
  priceRows,
  speakingStaff,
  staffFor,
  type BookingPreset,
  type BookingStep,
  type ContactForm,
  type ContactProblem,
} from '../booking';
import { previousProducts, type BookingProducts } from '../bookingProducts';
import { BookingProductsCard } from './BookingProductsCard';
import { API_URL, WEB_URL } from '../config';
import { FormFeedback } from '../FormFeedback';
import { WishesPicker } from '../WishesPicker';
import { WishPhotosPicker } from '../WishPhotosPicker';
import {
  answeredWishChoices,
  asksWishes,
  NO_WISHES,
  wishesToSend,
  type VisitWishes,
} from '../wishes';
import {
  errorText,
  formFailure,
  isNetworkError,
  validationField,
  wishFields,
  type FormFailure,
  type WishField,
} from '../errors';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { SignInForm } from './SignInScreen';
import { bookingRulesStore, tokenStore } from '../storage';
import { paymentNoticeAmount } from '../paymentNotice';
import {
  ANY_STAFF,
  dayChip,
  formatDay,
  formatPrice,
  servicePriceText,
  nearestByStaff,
  nearestText,
  ratingText,
  slotsByDay,
} from '../format';
import { fill, type Dictionary } from '../i18n';
import { dialForTimeZone } from '../phone';
import { directionsUrl, durationText, serviceGroups, specialtyText } from '../salon';
import { shareSalon, visitShareMessage } from '../share';
import { shareTools } from './shareTools';
import { Button, Card, Chip, colors, ErrorText, FieldInput, Heading, Pressable } from '../ui';
import { StepFooter, StepHeader } from './booking/BookingStepLayout';
import { SlotList } from './booking/SlotList';
import { WaitlistPanel } from './WaitlistPanel';

/** A booking error in the client's words (the same texts as the web booking page). */
function bookingErrorText(error: unknown, t: Dictionary): string {
  if (error instanceof ApiError) {
    if (error.code === 'HOLD_EXPIRED' || error.code === 'NOT_FOUND') return t.book.HOLD_EXPIRED;
    if (error.code === 'REQUEST_IN_PROGRESS') return t.visits.status.held;
    if (error.code === 'TOO_MANY_ATTEMPTS') return t.book.TOO_MANY_ATTEMPTS;
    if (error.code === 'TOO_MANY_CODES') return t.book.TOO_MANY_CODES;
    if (error.code === 'CODE_EXPIRED' || error.code === 'CODE_NOT_SENT') {
      return t.signIn.newCodeNeeded;
    }
  }
  return errorText(error, t);
}

const PROBLEM_TEXT: Record<ContactProblem, (t: Dictionary) => string> = {
  name: (t) => t.book.badName,
  phone: (t) => t.book.badPhone,
  email: (t) => t.book.badEmail,
  terms: (t) => t.book.termsNeeded,
};

const AVAILABILITY_TTL = 30_000;
type CachedDay = { slots: Slot[]; durationMinutes: number; loadedAt: number };
type AvailabilityQuery = Parameters<ClientApi['availability']>[1];
type ProductReservationResult = { confirmed: number; unconfirmed: number };

export async function reserveBookingProducts(
  api: Pick<ClientApi, 'reserveByToken'>,
  manageToken: string,
  productIds: string[],
): Promise<ProductReservationResult> {
  let confirmed = 0;
  for (const productId of productIds) {
    try {
      await withNetworkTimeout(api.reserveByToken(manageToken, productId));
      confirmed++;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error;
      // A lost response leaves this product unconfirmed. Continue with the other products.
    }
  }
  return { confirmed, unconfirmed: productIds.length - confirmed };
}

// Calendar days and slot labels belong to the salon, even when the phone is abroad.
function useBookingDay(timeZone: string, active: boolean) {
  const [day, setDay] = useState(() => todayIn(timeZone));
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      setDay(todayIn(timeZone));
      timer = setTimeout(update, 60_000 - (Date.now() % 60_000));
    }
    update();
    return () => clearTimeout(timer);
  }, [active, timeZone]);
  return active ? day : '';
}

function useBookingTimes(slug: string, query: AvailabilityQuery | null, preferredDay: string) {
  const [cache, setCache] = useState(() => new Map<string, Map<string, CachedDay>>());
  const reload = useCallback(() => setCache(new Map()), []);
  const dates = useMemo(
    () => (query ? Array.from({ length: BOOKING_DAYS }, (_, i) => addDays(query.from, i)) : []),
    [query],
  );
  const [view, setView] = useState<{
    query: AvailabilityQuery;
    cache: typeof cache;
    days: Map<string, CachedDay>;
    error?: unknown;
  } | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const key = JSON.stringify([slug, query]);
    const days = cache.get(key) ?? new Map<string, CachedDay>();
    cache.set(key, days);
    const now = Date.now();
    for (const [date, day] of days) {
      if (now - day.loadedAt >= AVAILABILITY_TTL) days.delete(date);
    }
    const publish = (error?: unknown) => {
      if (!controller.signal.aborted) setView({ query, cache, days: new Map(days), error });
    };
    publish();

    // Keep the ordinary path to one range request. If the client picks a day before it
    // finishes, fetch that day first, then fill only the gaps needed for hints and the waitlist.
    const reader = new ClientApi(API_URL, tokenStore, (url, init) =>
      fetch(url, { ...init, signal: controller.signal }),
    );
    const load = async (range: string[]) => {
      const { slots, durationMinutes } = await withNetworkTimeout(
        reader.availability(slug, {
          ...query,
          from: range[0]!,
          to: range[range.length - 1]!,
        }),
      );
      if (controller.signal.aborted) return;
      const grouped = new Map(slotsByDay(slots).map((day) => [day.date, day.slots]));
      const loadedAt = Date.now();
      for (const date of range)
        days.set(date, { slots: grouped.get(date) ?? [], durationMinutes, loadedAt });
      publish();
    };
    async function loadMissing() {
      if (dates.includes(preferredDay) && !days.has(preferredDay)) await load([preferredDay]);
      for (let i = 0; i < dates.length && !controller.signal.aborted;) {
        if (days.has(dates[i]!)) {
          i++;
          continue;
        }
        const first = i;
        while (i < dates.length && !days.has(dates[i]!)) i++;
        await load(dates.slice(first, i));
      }
    }
    void loadMissing().catch((error: unknown) => {
      publish(error);
      controller.abort();
    });
    return () => controller.abort();
  }, [slug, query, preferredDay, cache, dates]);

  const result = view?.query === query && view.cache === cache ? view : null;
  return { dates, result, reload };
}

export function BookingScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  person?: ClientPerson;
  onSignedIn: (person: ClientPerson) => void;
  onSessionEnded: () => void;
  /** Start with this service (and specialist): "Book again" or "Book" on a loyalty card. */
  preset?: BookingPreset;
  onBack: () => void;
  onFinished: () => void;
}) {
  const { api, t, locale, salon } = props;
  const b = t.book;
  const [start] = useState(() => bookingStart(salon, props.preset));
  const [step, setStep] = useState<BookingStep | 'summary' | 'wishes'>(start.step);
  const [serviceId, setServiceId] = useState(start.serviceId);
  const [staffId, setStaffId] = useState<string | undefined>(start.staffId);
  /** Task Q2: the specialist of the QR code the client scanned — "who" is settled, not "what". */
  const [qrStaffId, setQrStaffId] = useState(start.qrStaffId);
  const qrStaff = qrStaffId ? salon.staff.find((s) => s.id === qrStaffId) : undefined;
  /** Task 70c: a price line of several specialists — "any of these", or one picked over the times. */
  const [rowStaff, setRowStaff] = useState<string[]>([]);
  /** Came from a price line straight to the times: "back" returns to the price list. */
  const [fromList, setFromList] = useState(false);
  const [changeStaff, setChangeStaff] = useState(false);
  const questions = salon.wishQuestions;
  const hasQuestions = asksWishes(questions);
  const [wishes, setWishes] = useState<VisitWishes>(NO_WISHES);
  const [photosOpen, setPhotosOpen] = useState(false);
  /** Task 81: "Speaks EN" — only the specialists who speak the chosen language. */
  // Task 192: several languages at once (anyone speaking one of them).
  const [speaksOpen, setSpeaksOpen] = useState(false);
  const [speaks, setSpeaks] = useState<SpokenLanguage[]>([]);
  // Shown until the client picks something: the service or specialist is no longer online.
  const [gone, setGone] = useState(start.gone);
  const presetStep = props.preset && start.step !== 'service' ? start.step : null;
  const [selectedDay, setDay] = useState('');
  const selection = JSON.stringify([salon.slug, serviceId, staffId, rowStaff]);
  const [bonus, setBonus] = useState<{ id: string; amount: number }>();
  const [hold, setHold] = useState<(Hold & { selection: string }) | null>(null);
  const [holdingSlot, setHoldingSlot] = useState<Slot | null>(null);
  const [payNotice, setPayNotice] = useState<{
    holdId: string;
    amount: ReturnType<typeof paymentNoticeAmount>;
  } | null>(null);
  const currentNotice = hold && hold.holdId === payNotice?.holdId ? payNotice : null;
  const [form, setForm] = useState<ContactForm>({
    name: '',
    phone: `+${dialForTimeZone(salon.timezone)} `,
    email: props.person?.email ?? '',
    acceptTerms: false,
    marketingConsent: false,
  });
  const { person, onSessionEnded } = props;
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [acceptedBefore, setAcceptedBefore] = useState(false);
  const [termsRejected, setTermsRejected] = useState(false);
  const needsTerms = termsRejected || (!!currentNotice && !acceptedBefore);
  const [profileError, setProfileError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setReady(false);
    setProfileError(undefined);
    if (!person) {
      setPayNotice(null);
      return;
    }
    Promise.all([
      withNetworkTimeout(api.clientContact()),
      bookingRulesStore.accepted(person.id, salon.slug),
    ])
      .then(([contact, accepted]) => {
        if (!active) return;
        setForm({
          name: contact.name ?? '',
          phone: contact.phone || `+${dialForTimeZone(salon.timezone)} `,
          email: person.email,
          acceptTerms: false,
          marketingConsent: false,
        });
        setEditing(!contact.name || !contact.phone);
        setAcceptedBefore(accepted);
        setTermsRejected(false);
        setInvalidContact(null);
        setReady(true);
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) onSessionEnded();
        else setProfileError(error);
      });
    return () => {
      active = false;
    };
  }, [api, person, salon.slug, salon.timezone, onSessionEnded, attempt]);
  const [done, setDone] = useState<BookingConfirmed | null>(null);
  const [calendarInfo, setCalendarInfo] = useState<'opened' | 'error'>();
  const [mapFailed, setMapFailed] = useState(false);
  // Task 418: what "Udostępnij wizytę" says after it ran (copied, failed).
  const [shareInfo, setShareInfo] = useState('');
  const [invalidContact, setInvalidContact] = useState<ContactProblem | null>(null);
  const [failure, setFailure] = useState<(FormFailure & { confirmationPending?: boolean }) | null>(
    null,
  );
  const [invalidWish, setInvalidWish] = useState<WishField>();
  const setError = useCallback((message: string) => setFailure(message ? { message } : null), []);
  const fail = useCallback(
    (error: unknown, retry: () => void, confirming = false) => {
      const problem = formFailure(error, t, retry, bookingErrorText(error, t));
      if (error instanceof ApiError && error.code === 'REQUEST_IN_PROGRESS') problem.retry = retry;
      setFailure({ ...problem, confirmationPending: confirming && !!problem.retry });
    },
    [t],
  );
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const setSubmitting = useCallback((value: boolean) => {
    submitting.current = value;
    setBusy(value);
  }, []);
  const holdRef = useRef<Hold | null>(null);
  holdRef.current = hold;
  const doneRef = useRef(false);
  doneRef.current = done !== null;
  const [suggestions, setSuggestions] = useState<BookingProducts | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const presetIds = props.preset?.productIds;
  const productIds = presetIds?.length ? presetIds : selectedIds;
  const suggestFor =
    hold && !presetIds?.length && !props.preset?.productsSavedForNext ? person?.id : undefined;
  useEffect(() => {
    if (!suggestFor) return;
    let active = true;
    setSuggestions(null);
    setSelectedIds([]);
    // Start while contact details are on screen. Optional reads must never delay confirmation.
    void previousProducts(api, salon.slug).then(
      (items) => {
        if (active) setSuggestions(items);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [api, salon.slug, suggestFor]);
  const reservation = useRef<Promise<ProductReservationResult> | null>(null);
  const [products, setProducts] = useState<ProductReservationResult | null>(null);
  useEffect(() => {
    if (!done || !productIds?.length) return;
    let visible = true;
    // Reuse the pending result if the effect runs again; a second POST could reserve twice.
    reservation.current ??= reserveBookingProducts(api, done.manageToken, productIds);
    void reservation.current.then(
      (result) => {
        if (visible) setProducts(result);
      },
      () => {
        if (visible) onSessionEnded();
      },
    );
    return () => {
      visible = false;
    };
  }, [done, api, productIds, onSessionEnded]);

  const service = salon.services.find((s) => s.id === serviceId);
  const staffList = staffFor(salon, serviceId);
  const languages = filterLanguages(staffList);
  const activeSpeaks = speaks.filter((l) => languages.includes(l));
  const shownStaff = speakingStaff(staffList, activeSpeaks);
  /** Task 62: specialists' own prices — each one's price is shown when they differ. */
  const pricesDiffer = !!service && service.priceFromGrosze < service.priceToGrosze;
  const staffPrice = (id: string): number =>
    salon.staff.find((s) => s.id === id)?.prices.find((p) => p.serviceId === serviceId)
      ?.priceGrosze ??
    service?.priceGrosze ??
    0;

  // The staff hints and "any specialist" use exactly the same availability query.
  const from = useBookingDay(salon.timezone, !!person && (step === 'staff' || step === 'time'));
  const hasStaff = staffList.length > 0;
  const selectedStaff = step === 'time' ? staffId : undefined;
  const selectedRow = step === 'time' && !staffId && rowStaff.length > 1 ? rowStaff : undefined;
  const query = useMemo(
    () =>
      from && hasStaff
        ? {
            serviceId,
            staffId: selectedStaff,
            staffIds: selectedRow,
            from,
            to: addDays(from, BOOKING_DAYS - 1),
          }
        : null,
    [serviceId, selectedStaff, selectedRow, from, hasStaff],
  );
  const {
    dates,
    result,
    reload: reloadSlots,
  } = useBookingTimes(salon.slug, query, step === 'time' ? selectedDay : '');
  const nearest = useMemo(
    () =>
      step === 'staff' && result && result.days.size > 0
        ? nearestByStaff(Array.from(result.days.values()).flatMap((day) => day.slots))
        : null,
    [step, result],
  );
  function nearestFree(id: string): string | undefined {
    if (nearest === null) return undefined;
    const today = from;
    return nearestText(nearest.get(id), { today, tomorrow: addDays(today, 1) }, b, locale);
  }

  const backToTimes = useCallback(
    (message: string) => {
      reloadSlots();
      setHold(null);
      setPayNotice(null);
      setError(message);
      setStep('time');
    },
    [setError, reloadSlots],
  );

  // A lost confirmation can already have booked the visit. Keep its exact retry
  // available after expiry so the API can return the original result.
  const canExpire =
    (step === 'details' || step === 'wishes' || step === 'summary' || step === 'time') &&
    !busy &&
    !failure?.confirmationPending;
  useEffect(() => {
    if (!hold || !canExpire) return;
    const timer = setTimeout(
      () => backToTimes(b.HOLD_EXPIRED),
      Math.max(0, Date.parse(hold.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [hold, canExpire, backToTimes, b.HOLD_EXPIRED]);

  // Leaving the booking gives the held time back to the salon.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (holdRef.current && !doneRef.current) void api.releaseHold(holdRef.current);
    };
  }, [api]);

  const goBack = useCallback(() => {
    if (submitting.current) return;
    setError('');
    if (currentNotice) {
      setPayNotice(null);
      return;
    }
    if (!person || step === presetStep) props.onBack();
    else if (step === 'staff') setStep('service');
    else if (step === 'time')
      setStep((staffList.length > 1 || presetStep === 'staff') && !fromList ? 'staff' : 'service');
    else if (step === 'details') setStep('time');
    else if (step === 'summary') setStep(hasQuestions ? 'wishes' : 'details');
    else if (step === 'wishes') setStep('details');
    else props.onBack();
  }, [
    step,
    hasQuestions,
    staffList.length,
    props,
    person,
    presetStep,
    fromList,
    currentNotice,
    setError,
  ]);

  // Android "back" goes one step back.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'done') return false;
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [goBack, step]);

  /** Task 70c: "Book" on a price line — its one specialist, or "any of these" with circles. */
  function pickRow(id: string, row: string[]) {
    setServiceId(id);
    setError('');
    setGone(undefined);
    setStaffId(row.length === 1 ? row[0] : undefined);
    setRowStaff(row.length > 1 ? row : []);
    setFromList(true);
    setStep('time');
  }

  function pickService(id: string) {
    setServiceId(id);
    setError('');
    setGone(undefined);
    setRowStaff([]);
    setFromList(false);
    const who = staffFor(salon, id);
    // Task Q2: the specialist of the QR code does this service → straight to their times.
    if (qrStaff && who.some((s) => s.id === qrStaff.id)) {
      setStaffId(qrStaff.id);
      setStep('time');
      return;
    }
    // With one specialist there is nothing to choose.
    if (who.length === 1) {
      setStaffId(who[0]!.id);
      setStep('time');
    } else {
      setStaffId(undefined);
      setStep('staff');
    }
  }

  function filterStaff(id?: string) {
    setChangeStaff(false);
    if (submitting.current) return;
    setFailure(null);
    setStaffId(id);
  }

  const lastHoldAttempt = useRef<{
    selection: string;
    start: string;
    key: string;
    releaseHoldToken?: string;
  } | null>(null);
  const pickTime = useCallback(
    async function pickTime(slot: Slot) {
      if (submitting.current) return;
      setSubmitting(true);
      setHoldingSlot(slot);
      setError('');
      const attempt =
        lastHoldAttempt.current?.selection === selection &&
        lastHoldAttempt.current.start === slot.start
          ? lastHoldAttempt.current
          : {
              selection,
              start: slot.start,
              key: newRequestKey(),
              releaseHoldToken: hold?.holdToken,
            };
      lastHoldAttempt.current = attempt;
      // The server releases the previous hold before it tries the replacement.
      setHold(null);
      try {
        const request = api.hold(
          salon.slug,
          {
            serviceId,
            ...(staffId ? { staffId } : rowStaff.length > 1 ? { staffIds: rowStaff } : {}),
            start: slot.start,
            releaseHoldToken: attempt.releaseHoldToken,
          },
          attempt.key,
        );
        // Keep watching the original request even if the screen has timed out.
        const created = await withNetworkTimeout(
          request.then((result) => {
            if (!mounted.current && !doneRef.current && result?.holdToken)
              void api.releaseHold(result);
            return result;
          }),
        );
        if (!mounted.current) return;
        if (!created?.holdToken) throw new TypeError('Incomplete hold response');
        lastHoldAttempt.current = null;
        holdRef.current = created;
        setPayNotice(null);
        reloadSlots();
        setHold({ ...created, selection });
        setDay(created.date);
        setStep('details');
      } catch (e) {
        if (!isNetworkError(e) && !(e instanceof ApiError && e.code === 'REQUEST_IN_PROGRESS')) {
          lastHoldAttempt.current = null;
        }
        if (!mounted.current) return;
        if (e instanceof ApiError && e.status === 401) return onSessionEnded();
        fail(e, () => void pickTime(slot));
        if (afterBookingError(e) === 'reloadTimes') reloadSlots();
      } finally {
        setHoldingSlot(null);
        setSubmitting(false);
      }
    },
    [
      api,
      salon.slug,
      selection,
      serviceId,
      staffId,
      rowStaff,
      hold,
      reloadSlots,
      setError,
      setSubmitting,
      fail,
      onSessionEnded,
    ],
  );

  function updateContact(field: 'name' | 'email' | 'phone', value: string) {
    setFailure(null);
    if (invalidContact === field) setInvalidContact(null);
    setForm((current) => ({ ...current, [field]: value }));
  }

  function contactError(e: unknown, retry: () => void, confirming = false) {
    const field = validationField(e, ['name', 'phone', 'email', 'acceptTerms']);
    if (field) {
      if (field === 'acceptTerms') {
        setTermsRejected(true);
        setForm((current) => ({ ...current, acceptTerms: false }));
      } else setEditing(true);
      setInvalidContact(field === 'acceptTerms' ? 'terms' : field);
      setStep(field === 'acceptTerms' ? 'summary' : 'details');
    } else {
      fail(e, retry, confirming);
    }
  }

  function showWishError(error: unknown): boolean {
    const field = validationField(
      error,
      wishFields.map((field) => `wishes.${field}` as const),
    );
    if (!field) return false;
    setInvalidWish(wishFields.find((key) => field === `wishes.${key}`));
    setStep('wishes');
    return true;
  }

  function showPayNotice(error: unknown, holdId: string): boolean {
    if (error instanceof ApiError && error.code === 'BOOKING_PAY_FIRST') {
      setPayNotice({ holdId, amount: paymentNoticeAmount(error.details) });
      return true;
    }
    if (!isNetworkError(error)) setPayNotice(null);
    return false;
  }

  const confirmationAttempt = useRef(0);
  const [awaitingReply, setAwaitingReply] = useState(false);
  useEffect(() => {
    return () => {
      confirmationAttempt.current++;
    };
  }, [hold?.holdId, step, person?.id]);

  /** Task 180e: signed in - no code; the visit is booked with the session's email. */
  async function confirmSignedIn(payNoticeAccepted = false) {
    if (!person || !ready || !hold || submitting.current) return;
    setInvalidWish(undefined);
    setError('');
    setInvalidContact(null);
    const checked = checkContact(
      { ...form, acceptTerms: !needsTerms || form.acceptTerms },
      dialForTimeZone(salon.timezone),
    );
    if (!checked.ok) {
      setInvalidContact(checked.problem);
      if (checked.problem !== 'terms') setEditing(true);
      setStep(checked.problem === 'terms' ? 'summary' : 'details');
      return;
    }
    const attempt = ++confirmationAttempt.current;
    setAwaitingReply(false);
    setSubmitting(true);
    setError('');
    try {
      const { email: _email, ...contact } = checked.contact;
      const questions = salon.wishQuestions;
      let settled = false;
      const request = api
        .confirmBookingSignedIn(
          hold,
          contact,
          locale,
          asksWishes(questions) ? wishesToSend(wishes, questions) : undefined,
          payNoticeAccepted,
          bonus?.id === hold.holdId ? bonus.amount : undefined,
        )
        .finally(() => {
          settled = true;
        });
      let confirmed: BookingConfirmed;
      try {
        confirmed = await withNetworkTimeout(request);
      } catch (error) {
        if (settled) throw error;
        if (attempt !== confirmationAttempt.current) return;
        // A timeout unlocks Retry, but the original POST may still confirm the visit.
        setSubmitting(false);
        setAwaitingReply(true);
        fail(error, () => void confirmSignedIn(payNoticeAccepted), true);
        confirmed = await request;
      }
      if (attempt !== confirmationAttempt.current) return;
      if (!confirmed?.appointment) throw new TypeError('Incomplete confirmation response');
      await bookingRulesStore.remember(person.id, salon.slug);
      if (attempt !== confirmationAttempt.current) return;
      setError('');
      setDone(confirmed);
      setStep('done');
    } catch (e) {
      if (attempt !== confirmationAttempt.current) return;
      if (e instanceof ApiError && e.status === 401) {
        onSessionEnded();
        return;
      }
      if (!validationField(e, ['acceptTerms']) && showPayNotice(e, hold.holdId)) return;
      if (afterBookingError(e, 'held') === 'pickTimeAgain') backToTimes(bookingErrorText(e, t));
      else if (!showWishError(e))
        contactError(e, () => void confirmSignedIn(payNoticeAccepted), true);
    } finally {
      if (attempt === confirmationAttempt.current) {
        setAwaitingReply(false);
        setSubmitting(false);
      }
    }
  }

  const slotPrices = useMemo(
    () =>
      new Map(
        priceRows(salon, serviceId).flatMap((row) =>
          row.staff.map((person) => [person.id, row.priceGrosze] as const),
        ),
      ),
    [salon, serviceId],
  );
  const steps = {
    staff: [b.stepStaff, b.chooseMaster],
    time: [b.stepTime, b.pickTime],
    details: [b.stepDetails, b.yourVisit],
    wishes: [t.wishStep.title, t.wishStep.moodQ],
    summary: [b.summary, b.summary],
  } as const;
  const currentStep = step in steps ? steps[step as keyof typeof steps] : undefined;
  const progress = bookingProgress(step === 'wishes' ? 'details' : step).flatMap(
    (item): { key: keyof typeof steps; current: boolean }[] =>
      hasQuestions && item.key === 'details'
        ? [
            { ...item, current: step === 'details' },
            { key: 'wishes', current: step === 'wishes' },
          ]
        : [item],
  );
  const complete = !!result && result.days.size === dates.length;
  const freeDates = useMemo(
    () => dates.filter((date) => result?.days.get(date)?.slots.length),
    [dates, result],
  );
  const selectedHold = hold?.selection === selection ? hold : null;
  // A day picked during loading stays selected even when the completed range has no times on it.
  const visibleDates = complete
    ? dates.filter(
        (date) =>
          date === selectedDay ||
          date === selectedHold?.date ||
          result.days.get(date)?.slots.length,
      )
    : dates;
  const day = visibleDates.includes(selectedDay) ? selectedDay : visibleDates[0];
  const daySlots = day ? result?.days.get(day)?.slots : undefined;

  const heldOnDay = selectedHold?.date === day ? selectedHold : null;

  const heldStart = heldOnDay?.start;
  const availableSlots = useMemo(
    () => (heldStart ? daySlots?.filter((slot) => slot.start !== heldStart) : daySlots),
    [daySlots, heldStart],
  );

  const heldListPrice =
    hold && hold.listPriceGrosze != null
      ? formatPrice(hold.listPriceGrosze, hold.currency, locale)
      : undefined;
  const heldPrice = hold && formatPrice(hold.priceGrosze, hold.currency, locale);

  const contactTop = useRef(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);
  const firstSlot = daySlots?.[0];
  const previewHold = step === 'time' ? heldOnDay : step === 'staff' ? null : selectedHold;
  const footerStaff =
    step === 'staff'
      ? (shownStaff.find((s) => s.id === staffId) ??
        (activeSpeaks.length ? shownStaff[0] : undefined))
      : staffList.find((s) => s.id === staffId);
  const staffLabel = footerStaff?.displayName ?? b.anyMaster;
  const price = previewHold
    ? formatPrice(previewHold.priceGrosze, previewHold.currency, locale)
    : footerStaff
      ? formatPrice(staffPrice(footerStaff.id), salon.currency, locale)
      : service
        ? servicePriceText(service, salon.currency, locale, b.priceFrom)
        : '';
  const summaryLine = [
    service && durationText(service.durationMinutes, t.units),
    previewHold
      ? formatDay(previewHold.date, locale)
      : step === 'time' && day && firstSlot
        ? formatDay(day, locale)
        : null,
    previewHold?.time ?? (step === 'time' ? firstSlot?.time : null),
    previewHold?.staffName ?? (hasStaff ? staffLabel : null),
  ]
    .filter(Boolean)
    .join(' · ');
  function pickMaster(id?: string) {
    if (
      !id &&
      result &&
      (result.error ||
        Array.from(result.days.values()).some(
          (day) => Date.now() - day.loadedAt >= AVAILABILITY_TTL,
        ))
    )
      reloadSlots();
    setStaffId(id);
    setChangeStaff(false);
    setStep('time');
  }
  // The confirmation endpoint always uses the verified session email.
  async function signOutForBooking() {
    if (submitting.current) return;
    setSubmitting(true);
    try {
      await withNetworkTimeout(api.signOut());
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        fail(error, signOutForBooking);
        return;
      }
    } finally {
      setSubmitting(false);
    }
    // Photos, wishes and bonuses must not follow the client into another account.
    if (hold) void api.releaseHold(hold);
    setWishes(NO_WISHES);
    setBonus(undefined);
    backToTimes('');
    onSessionEnded();
  }

  function editContact() {
    setEditing(true);
    setStep('details');
  }
  function continueBooking() {
    if (step === 'staff') {
      pickMaster(footerStaff?.id);
    } else if (step === 'time') {
      if (heldOnDay && Date.parse(heldOnDay.expiresAt) <= Date.now()) backToTimes(b.HOLD_EXPIRED);
      else if (heldOnDay) setStep('details');
      else if (firstSlot) void pickTime(firstSlot);
    } else if (step === 'details') {
      const checked = checkContact({ ...form, acceptTerms: true }, dialForTimeZone(salon.timezone));
      if (!checked.ok) {
        setInvalidContact(checked.problem);
        setEditing(true);
        return;
      }
      setFailure(null);
      setStep(hasQuestions ? 'wishes' : 'summary');
    } else if (step === 'wishes') setStep('summary');
    else if (step === 'summary') void confirmSignedIn(!!currentNotice);
  }
  if (!person)
    return (
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Button kind="link" label={b.back} onPress={props.onBack} />
        {qrStaff && (
          <View style={styles.qrStaff} testID="qr-staff">
            <Text style={styles.qrStaffText}>{fill(b.qrStaff, { name: qrStaff.displayName })}</Text>
          </View>
        )}
        <SignInForm booking api={api} locale={locale} t={t} onSignedIn={props.onSignedIn} />
      </ScrollView>
    );
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
      >
        {step !== 'done' ? (
          <StepHeader
            title={currentStep?.[1] ?? b.pickService}
            progress={
              currentStep &&
              fill(hasQuestions ? t.wishStep.bookingProgress : b.progress, {
                n: String(progress.findIndex((item) => item.current) + 1),
              })
            }
            steps={
              currentStep && progress.map(({ key, current }) => ({ label: steps[key][0], current }))
            }
            back={b.back}
            close={t.salon.closePhoto}
            busy={busy}
            onBack={goBack}
            onClose={props.onBack}
          />
        ) : (
          <Text style={styles.brand}>{salon.name.toUpperCase()}</Text>
        )}
        {presetStep && step === presetStep ? (
          <Button
            kind="link"
            label={b.otherService}
            disabled={busy}
            onPress={() => {
              setError('');
              setGone(undefined);
              setStep('service');
            }}
          />
        ) : null}
        {gone && (step === 'service' || step === 'staff' || step === 'time') ? (
          <Text role="note" style={styles.muted}>
            {gone === 'service' ? b.serviceGone : b.staffGone}
          </Text>
        ) : null}

        <FormFeedback
          failure={
            (step === 'staff' || step === 'time') && result?.error
              ? formFailure(result.error, t, reloadSlots, bookingErrorText(result.error, t))
              : failure
          }
          retryLabel={t.retry}
          busy={busy}
        />

        {step === 'service' ? (
          <View style={{ gap: 12 }}>
            {qrStaff ? (
              <View style={styles.qrStaff} testID="qr-staff">
                <Text style={styles.qrStaffText}>
                  {fill(b.qrStaff, { name: qrStaff.displayName })}
                </Text>
                <Button kind="link" label={b.qrStaffAny} onPress={() => setQrStaffId(undefined)} />
              </View>
            ) : null}
            {salon.services.length === 0 ? <Text style={styles.muted}>{b.salonClosed}</Text> : null}
            {serviceGroups(salon).map((g) => (
              <View key={g.id ?? 'other'} style={{ gap: 8 }}>
                {salon.categories.length > 0 ? (
                  <Text style={styles.group}>{g.name ?? t.salon.uncategorized}</Text>
                ) : null}
                {g.services.map((s) => {
                  const titleID = `booking-service-${s.id}`;
                  const rows = priceRows(salon, s.id);
                  return (
                    <View key={s.id} style={{ gap: 2 }}>
                      <Choice
                        title={s.name}
                        titleID={titleID}
                        selected={s.id === serviceId}
                        photoUrl={s.photoUrl}
                        meta={durationText(s.durationMinutes, t.units)}
                        right={servicePriceText(s, salon.currency, locale, b.priceFrom)}
                        onPress={() => pickService(s.id)}
                      />
                      {rows
                        .filter((r) => rows.length > 1 || r.staff.length === 1)
                        .map((r) => {
                          const names = r.staff.map((x) => x.displayName).join(', ');
                          const offer = `${formatPrice(r.priceGrosze, salon.currency, locale)} · ${durationText(r.durationMinutes, t.units)}`;
                          return (
                            <Pressable
                              key={`${r.priceGrosze}|${r.durationMinutes}`}
                              accessibilityRole="button"
                              accessibilityLabel={`${fill(b.bookRow, { names })}, ${offer}`}
                              accessibilityHint={s.name}
                              aria-describedby={titleID}
                              onPress={() =>
                                pickRow(
                                  s.id,
                                  r.staff.map((x) => x.id),
                                )
                              }
                              style={({ pressed }) => [
                                styles.priceRow,
                                pressed && { opacity: 0.7 },
                              ]}
                            >
                              <Text style={[styles.text, styles.choiceDetails]}>{names}</Text>
                              <Text style={[styles.muted, styles.offer]}>{offer}</Text>
                              <Text aria-hidden style={styles.chevron}>
                                ›
                              </Text>
                            </Pressable>
                          );
                        })}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}

        {step === 'staff' ? (
          <View style={{ gap: 8 }}>
            {languages.length > 0 ? (
              <Button
                kind="secondary"
                label={`${b.speaksFilter} ${speaksOpen ? '▴' : '▾'}${activeSpeaks.length ? ` (${activeSpeaks.length})` : ''}`}
                a11yLabel={filterLabel(b.speaksFilter, activeSpeaks.length)}
                expanded={speaksOpen}
                onPress={() => setSpeaksOpen(!speaksOpen)}
              />
            ) : null}
            {languages.length > 0 && speaksOpen ? (
              <View role="group" style={styles.chips} accessibilityLabel={b.speaksFilter}>
                <Chip
                  label={b.speaksAll}
                  pressed={activeSpeaks.length === 0}
                  onPress={() => setSpeaks([])}
                />
                {languages.map((l) => (
                  <Chip
                    key={l}
                    label={t.spoken[l]}
                    pressed={activeSpeaks.includes(l)}
                    onPress={() =>
                      setSpeaks(
                        activeSpeaks.includes(l)
                          ? activeSpeaks.filter((x) => x !== l)
                          : [...activeSpeaks, l],
                      )
                    }
                  />
                ))}
              </View>
            ) : null}
            {/* "Any specialist" could pick someone without the language: hidden while filtering. */}
            {!hasStaff ? (
              <Text role="status" aria-live="polite" style={styles.muted}>
                {b.noStaffForService}
              </Text>
            ) : null}
            {!hasStaff || activeSpeaks.length > 0 ? null : (
              <Choice
                title={b.anyMaster}
                selected={!staffId}
                meta={b.earliest}
                free={nearestFree(ANY_STAFF)}
                right={
                  pricesDiffer && service
                    ? servicePriceText(service, salon.currency, locale, b.priceFrom)
                    : undefined
                }
                onPress={() => pickMaster()}
              />
            )}
            {shownStaff.map((s) => (
              <View key={s.id} style={{ gap: 6 }}>
                <Choice
                  title={s.displayName}
                  selected={s.id === staffId}
                  photoUrl={s.photoUrl}
                  codes={staffLanguageCodes(s.languages, t)}
                  meta={
                    [
                      specialtyText(s, t.specialty),
                      // Task 384: the specialist's stars, as on the salon cards of the catalogue.
                      s.rating != null ? ratingText(s, t.catalog.rating, locale) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  free={nearestFree(s.id)}
                  right={formatPrice(staffPrice(s.id), salon.currency, locale)}
                  onPress={() => pickMaster(s.id)}
                />
                <StaffPortfolio staff={s} t={t.salon} />
              </View>
            ))}
          </View>
        ) : null}

        {step === 'time' ? (
          <View style={{ gap: 12 }}>
            {rowStaff.length <= 1 && (
              <Button
                kind="secondary"
                label={staffLabel + ' ▾'}
                a11yLabel={staffLabel}
                expanded={changeStaff}
                disabled={busy}
                onPress={() => setChangeStaff(!changeStaff)}
              />
            )}
            {rowStaff.length > 1 || changeStaff ? (
              // Task 70c: the line's specialists over the times, "Any" first (as on Booksy).
              <View role="group" style={styles.chips} accessibilityLabel={b.pickStaff}>
                <Chip
                  label={b.anyShort}
                  pressed={!staffId}
                  disabled={busy}
                  onPress={() => filterStaff()}
                />
                {(rowStaff.length > 1 ? rowStaff : staffList.map((s) => s.id)).map((id) => {
                  const who = salon.staff.find((x) => x.id === id);
                  return who ? (
                    <Chip
                      key={id}
                      label={who.displayName}
                      pressed={staffId === id}
                      disabled={busy}
                      onPress={() => filterStaff(id)}
                    />
                  ) : null;
                })}
              </View>
            ) : null}
            {visibleDates.length === 0 ? (
              <Text aria-live="polite" style={styles.muted}>
                {b.noSlotsAtAll}
              </Text>
            ) : (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.days}
                >
                  {visibleDates.map((date) => {
                    const chip = dayChip(date, locale);
                    const on = date === day;
                    return (
                      <Pressable
                        key={date}
                        accessibilityRole="button"
                        accessibilityLabel={formatDay(date, locale)}
                        aria-pressed={on}
                        accessibilityState={{ selected: on, disabled: busy }}
                        disabled={busy}
                        onPress={() => {
                          setFailure(null);
                          setDay(date);
                        }}
                        style={[styles.dayChip, on && styles.dayChipOn]}
                      >
                        <Text style={[styles.dayWeek, on && styles.onText]}>{chip.weekday}</Text>
                        <Text style={[styles.dayNumber, on && styles.onText]}>{chip.day}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                {day ? <Text style={styles.strong}>{formatDay(day, locale)}</Text> : null}
                {!daySlots && !result?.error ? (
                  <Text aria-live="polite" style={styles.muted}>
                    {t.visit.loadingSlots}
                  </Text>
                ) : null}
                {!heldOnDay && daySlots?.length === 0 ? (
                  <View>
                    <Text aria-live="polite" style={styles.muted}>
                      {b.noSlotsDay}
                    </Text>
                    {freeDates.length > 0 && (
                      <Button
                        kind="link"
                        label={b.earliest + ' · ' + formatDay(freeDates[0]!, locale)}
                        onPress={() => setDay(freeDates[0]!)}
                      />
                    )}
                  </View>
                ) : null}
                {holdingSlot ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {fill(b.holdingTime, { time: holdingSlot.time })}
                  </Text>
                ) : null}
                {heldOnDay ? (
                  <Chip
                    label={heldOnDay.time}
                    pressed
                    disabled={busy}
                    onPress={() => {
                      setError('');
                      if (Date.parse(heldOnDay.expiresAt) <= Date.now())
                        backToTimes(b.HOLD_EXPIRED);
                      else setStep('details');
                    }}
                  />
                ) : null}
                <SlotList
                  slots={availableSlots}
                  slotPrices={slotPrices}
                  locale={locale}
                  currency={salon.currency}
                  t={t}
                  busy={busy}
                  holdingSlot={holdingSlot}
                  pickTime={pickTime}
                />
              </>
            )}
            {complete && service ? (
              <WaitlistPanel
                key={`${serviceId}-${staffId ?? ''}`}
                api={api}
                t={t}
                locale={locale}
                salon={salon}
                serviceId={service.id}
                staffId={staffId}
                days={result.days}
                duration={service.durationMinutes}
                signedIn={!!person}
              />
            ) : null}
          </View>
        ) : null}

        {(step === 'details' || step === 'summary') && hold ? (
          <Card>
            <Text style={styles.big}>
              {hold.time} · {formatDay(hold.date, locale)}
            </Text>
            <Text
              style={styles.text}
              role={heldListPrice ? 'group' : undefined}
              accessibilityLabel={
                heldListPrice
                  ? [
                      hold.serviceName,
                      hold.staffName,
                      `${t.visit.price} ${heldListPrice}`,
                      hold.happyHourPercent && `${t.visit.discount} −${hold.happyHourPercent}%`,
                      `${t.visit.toPay} ${heldPrice}`,
                    ]
                      .filter(Boolean)
                      .join(', ')
                  : undefined
              }
            >
              {hold.serviceName} · {hold.staffName} ·{' '}
              {heldListPrice ? (
                <Text style={{ textDecorationLine: 'line-through' }}>{heldListPrice}</Text>
              ) : null}
              {heldListPrice ? ' ' : ''}
              {heldPrice}
              {hold.happyHourPercent ? ` −${hold.happyHourPercent}%` : ''}
            </Text>
            {step === 'details' && service && (
              <Text style={styles.muted}>{durationText(service.durationMinutes, t.units)}</Text>
            )}
            <HoldCountdown key={hold.holdId} expiresAt={hold.expiresAt} label={b.heldFor} />
            <View style={{ flexDirection: 'row', marginLeft: -8 }}>
              <Button
                kind="link"
                label={t.visit.move}
                disabled={busy}
                onPress={() => {
                  setError('');
                  setPayNotice(null);
                  setStep('time');
                }}
              />
            </View>
          </Card>
        ) : null}

        {ready && salon.loyaltyEnabled && step === 'summary' && hold && (
          <VisitBonus
            key={hold.holdId}
            api={api}
            locale={locale}
            t={t}
            hold={hold}
            selected={bonus?.id === hold.holdId ? bonus.amount : 0}
            disabled={busy}
            onSessionEnded={onSessionEnded}
            onSelect={(amount) => setBonus({ id: hold.holdId, amount })}
          />
        )}
        {ready && currentNotice && step === 'summary' ? (
          <Card>
            <Text style={styles.section} accessibilityRole="alert">
              {b.payNotice}
            </Text>
            {currentNotice.amount ? (
              <Text style={styles.text}>
                {fill(b.payNoticeAmount, {
                  sum: formatPrice(
                    currentNotice.amount.value,
                    currentNotice.amount.currency,
                    locale,
                  ),
                })}
              </Text>
            ) : null}
          </Card>
        ) : null}
        {ready && needsTerms && step === 'summary' && hold ? (
          <Card>
            <Check
              label={b.acceptTerms}
              checked={form.acceptTerms}
              error={invalidContact === 'terms' ? b.termsNeeded : undefined}
              disabled={busy}
              onChange={(acceptTerms) => {
                if (busy) return;
                setFailure(null);
                if (invalidContact === 'terms') setInvalidContact(null);
                setForm({ ...form, acceptTerms });
              }}
            />
          </Card>
        ) : null}

        {(step === 'details' || step === 'summary') && !ready ? (
          profileError ? (
            <View>
              <ErrorText>{errorText(profileError, t)}</ErrorText>
              <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
            </View>
          ) : (
            <Text>{t.loading}</Text>
          )
        ) : null}
        {(step === 'details' || step === 'summary') && ready && hold && !currentNotice ? (
          <View
            style={{ gap: 12 }}
            onLayout={(event) => {
              contactTop.current = event.nativeEvent.layout.y;
            }}
          >
            {step === 'summary' ? (
              <Card>
                <View style={styles.guestHeader}>
                  <Text style={styles.guestTitle}>{b.whoIsComing}</Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    accessibilityLabel={b.editContact}
                    onPress={editContact}
                    style={styles.guestEdit}
                  >
                    <Text style={[styles.strong, { textDecorationLine: 'underline' }]}>
                      {b.editContact}
                    </Text>
                  </Pressable>
                </View>
                <View style={styles.guestRow}>
                  <View aria-hidden style={styles.guestAvatar}>
                    <Text adjustsFontSizeToFit numberOfLines={1} style={styles.guestInitials}>
                      {form.name
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => Array.from(part)[0])
                        .join('')
                        .toLocaleUpperCase(locale)}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.guestName}>{form.name}</Text>
                    <Text style={styles.muted}>{form.phone}</Text>
                    <Text style={styles.muted}>{form.email}</Text>
                  </View>
                </View>
              </Card>
            ) : (
              <Text style={styles.text}>
                {fill(b.bookingFor, {
                  contact: [form.name, editing ? null : form.phone, form.email]
                    .filter(Boolean)
                    .join(' · '),
                })}
              </Text>
            )}
            {step === 'details' &&
              (!editing ? (
                <Button kind="link" label={b.editContact} onPress={editContact} disabled={busy} />
              ) : (
                <>
                  <Field
                    label={b.name}
                    onInvalidLayout={
                      invalidContact === 'name'
                        ? (y) =>
                            scroll.current?.scrollTo({ y: contactTop.current + y, animated: false })
                        : undefined
                    }
                  >
                    <FieldInput
                      accessibilityLabel={b.name}
                      error={invalidContact === 'name' ? PROBLEM_TEXT.name(t) : undefined}
                      editable={!busy}
                      value={form.name}
                      onChangeText={(value) => updateContact('name', value)}
                      autoComplete="name"
                      textContentType="name"
                      style={styles.input}
                    />
                  </Field>
                  <Field
                    label={b.phone}
                    onInvalidLayout={
                      invalidContact === 'phone'
                        ? (y) =>
                            scroll.current?.scrollTo({ y: contactTop.current + y, animated: false })
                        : undefined
                    }
                  >
                    <FieldInput
                      accessibilityLabel={b.phone}
                      error={invalidContact === 'phone' ? PROBLEM_TEXT.phone(t) : undefined}
                      editable={!busy}
                      value={form.phone}
                      onChangeText={(value) => updateContact('phone', value)}
                      autoComplete="tel"
                      textContentType="telephoneNumber"
                      inputMode="tel"
                      style={styles.input}
                    />
                  </Field>
                  {invalidContact === 'email' && (
                    <Field
                      label={b.email}
                      onInvalidLayout={(y) =>
                        scroll.current?.scrollTo({ y: contactTop.current + y, animated: false })
                      }
                    >
                      <FieldInput
                        accessibilityLabel={b.email}
                        error={PROBLEM_TEXT.email(t)}
                        editable={false}
                        value={form.email}
                        style={styles.input}
                      />
                      <Button
                        kind="link"
                        label={t.visits.signOut}
                        disabled={busy}
                        onPress={() => void signOutForBooking()}
                      />
                    </Field>
                  )}
                </>
              ))}
            {step === 'summary' && (
              <Text style={styles.muted}>
                {b.agreementLead}{' '}
                <Text
                  accessibilityRole="link"
                  style={styles.legalLink}
                  onPress={() =>
                    void Linking.openURL(legalUrl(WEB_URL, locale, salon.slug, 'terms'))
                  }
                >
                  {b.rulesInline}
                </Text>{' '}
                {b.and}{' '}
                <Text
                  accessibilityRole="link"
                  style={styles.legalLink}
                  onPress={() =>
                    void Linking.openURL(legalUrl(WEB_URL, locale, salon.slug, 'privacy'))
                  }
                >
                  {b.privacyInline}
                </Text>
                .
              </Text>
            )}
            {editing && step === 'details' ? (
              <Check
                label={b.marketing}
                checked={form.marketingConsent}
                disabled={busy}
                onChange={(marketingConsent) => {
                  if (busy) return;
                  setFailure(null);
                  setForm({ ...form, marketingConsent });
                }}
              />
            ) : null}

            {step === 'summary' && hasQuestions && (
              <View style={{ gap: 4 }}>
                {[
                  wishes.mood && t.wishStep.bookingMood[wishes.mood],
                  wishes.drinkId
                    ? salon.wishQuestions?.drinkMenu?.find((d) => d.id === wishes.drinkId)?.name
                    : wishes.drink && t.wishStep.drink[wishes.drink],
                  wishes.note?.trim(),
                ]
                  .filter(Boolean)
                  .map((text, index) => (
                    <Text key={index} style={styles.text}>
                      {text}
                    </Text>
                  ))}
              </View>
            )}
            {step === 'details' && service?.wishPhotos && !photosOpen && (
              <Button kind="link" label={t.wishStep.photosQ} onPress={() => setPhotosOpen(true)} />
            )}
            {step === 'details' && photosOpen && service?.wishPhotos ? (
              <WishPhotosPicker key={hold.holdId} t={t} api={api} hold={hold} />
            ) : null}
          </View>
        ) : null}

        {step === 'summary' && ready && suggestFor && suggestions && (
          <BookingProductsCard
            items={suggestions}
            locale={locale}
            selected={selectedIds}
            disabled={busy || !!failure?.confirmationPending}
            toggle={(id) =>
              setSelectedIds((ids) =>
                ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id],
              )
            }
          />
        )}

        {step === 'wishes' && hasQuestions && (
          <View style={{ gap: 12 }}>
            <WishesPicker
              booking
              t={t}
              questions={questions}
              value={wishes}
              invalid={invalidWish}
              onChange={(value) => {
                setWishes(value);
                setInvalidWish(undefined);
                setFailure(null);
              }}
              onChoice={(value) => {
                if (answeredWishChoices(value, questions)) setStep('summary');
              }}
            />
            <Button
              kind="link"
              label={t.wishStep.skip}
              onPress={() => {
                setWishes(NO_WISHES);
                setInvalidWish(undefined);
                setFailure(null);
                setStep('summary');
              }}
            />
          </View>
        )}
        {step === 'done' && done ? (
          <View style={{ gap: 14 }}>
            <View style={styles.doneBadge} aria-hidden>
              <Text style={styles.doneMark}>✓</Text>
            </View>
            {/* Task 161b: the salon's cancellation guard asks it to accept this visit first. */}
            <Heading>
              {done.appointment.awaitingApproval ? b.doneTitleWaiting : b.doneTitle}
            </Heading>
            <Text style={styles.text}>
              {done.appointment.awaitingApproval ? b.doneLeadWaiting : b.doneLead}
            </Text>
            <Card>
              <Text style={styles.big}>
                {done.appointment.time} · {formatDay(done.appointment.date, locale)}
              </Text>
              <Text style={styles.text}>
                {done.appointment.service.name} · {done.appointment.staff.displayName}
              </Text>
              <Text style={styles.muted}>
                {salon.name}, {salon.addressLine}, {salon.city}
              </Text>
            </Card>
            {productIds?.length ? (
              <Text role="status" aria-live="polite" style={styles.text}>
                {products
                  ? [
                      products.confirmed > 0 &&
                        `✓ ${fill(t.visitProducts.brought, { n: String(products.confirmed) })}`,
                      products.unconfirmed > 0 &&
                        fill(t.visitProducts.reserveUnconfirmed, {
                          n: String(products.unconfirmed),
                        }),
                    ]
                      .filter(Boolean)
                      .join(' ')
                  : t.visitProducts.reserving}
              </Text>
            ) : null}
            {!done.appointment.awaitingApproval ? (
              <View style={{ gap: 4 }}>
                <Button
                  label={t.visit.addToCalendar}
                  onPress={() =>
                    void Linking.openURL(
                      `${API_URL}/v1/public/appointments/${encodeURIComponent(done.manageToken)}/calendar.ics`,
                    ).then(
                      () => setCalendarInfo('opened'),
                      () => setCalendarInfo('error'),
                    )
                  }
                />
                {calendarInfo === 'opened' && (
                  <Text role="status" style={styles.muted}>
                    {t.visit.calendarAdded}
                  </Text>
                )}
                {calendarInfo === 'error' && <ErrorText>{t.error.generic}</ErrorText>}
              </View>
            ) : null}
            <View style={{ gap: 4 }}>
              <Button
                kind="secondary"
                label={t.visit.directions}
                onPress={() => {
                  setMapFailed(false);
                  void Linking.openURL(directionsUrl(salon, Platform.OS)).catch(() =>
                    setMapFailed(true),
                  );
                }}
              />
              {mapFailed && <ErrorText>{t.error.generic}</ErrorText>}
            </View>
            {/* Task 418: tell someone when and where, right after booking (as on the site, 413). */}
            <Button
              kind="link"
              label={t.visit.share}
              onPress={() =>
                void shareSalon(
                  visitShareMessage(
                    t.visit.shareText,
                    {
                      service: done.appointment.service.name,
                      staff: done.appointment.staff.displayName,
                      day: formatDay(done.appointment.date, locale),
                      time: done.appointment.time,
                      salon: salon.name,
                      address: `${salon.addressLine}, ${salon.city}`,
                    },
                    directionsUrl(salon, 'web'),
                  ),
                  shareTools(),
                  'message',
                ).then((result) =>
                  setShareInfo(
                    result === 'copied'
                      ? t.visit.shareCopied
                      : result === 'failed'
                        ? t.visit.shareFailed
                        : '',
                  ),
                )
              }
            />
            {shareInfo ? (
              <Text role="status" style={styles.muted}>
                {shareInfo}
              </Text>
            ) : null}
            <Text style={styles.text}>{b.inVisits}</Text>
            <Button kind="link" label={b.toVisits} onPress={props.onFinished} />
          </View>
        ) : null}
      </ScrollView>
      {currentStep && (
        <StepFooter
          service={step === 'details' || step === 'summary' ? undefined : service?.name}
          paymentHint={step === 'summary' ? b.salonPayment : undefined}
          price={
            step === 'time' && !heldOnDay && firstSlot?.discountPercent
              ? price + ' · −' + firstSlot.discountPercent + '%'
              : price
          }
          details={summaryLine}
          label={step === 'summary' ? (currentNotice ? b.acceptPayNotice : b.reserve) : b.next}
          busy={busy || (awaitingReply && !!failure?.confirmationPending)}
          disabled={
            step === 'staff'
              ? !shownStaff.length
              : step === 'time'
                ? !heldOnDay && !firstSlot
                : !ready || !hold
          }
          onNext={continueBooking}
        />
      )}
    </View>
  );
}

function HoldCountdown({ expiresAt, label }: { expiresAt: string; label: string }) {
  const [time, setTime] = useState(() => countdown(expiresAt));
  useEffect(() => {
    const timer = setInterval(() => {
      if (Date.parse(expiresAt) <= Date.now()) {
        clearInterval(timer);
        setTime('0:00');
      } else {
        setTime(countdown(expiresAt));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return <Text style={styles.muted}>{fill(label, { time })}</Text>;
}

function Choice(props: {
  codes?: ReturnType<typeof staffLanguageCodes>;
  title: string;
  titleID?: string;
  selected: boolean;
  photoUrl?: string | null;
  meta?: string;
  /** The specialist's nearest free time (task 12). */
  free?: string;
  right?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      aria-pressed={props.selected}
      accessibilityLabel={choiceLabel(
        props.title,
        [props.codes?.label, props.meta].filter(Boolean).join(', '),
        props.free,
        props.right,
      )}
      onPress={props.onPress}
      style={({ pressed }) => [styles.choice, pressed && { opacity: 0.7 }]}
    >
      {props.photoUrl ? <PhotoThumbnail url={props.photoUrl} size="service" /> : null}
      <View style={styles.choiceDetails}>
        <Text nativeID={props.titleID} style={styles.strong}>
          {props.title}
        </Text>
        {props.codes && <Text style={styles.muted}>{props.codes.text}</Text>}
        {props.meta ? <Text style={styles.muted}>{props.meta}</Text> : null}
        {props.free ? <Text style={styles.free}>{props.free}</Text> : null}
      </View>
      {props.right ? <Text style={[styles.strong, styles.offer]}>{props.right}</Text> : null}
      <Text aria-hidden style={styles.chevron}>
        ›
      </Text>
    </Pressable>
  );
}

function Field(props: {
  label: string;
  hint?: string;
  onInvalidLayout?: (y: number) => void;
  children: ReactNode;
}) {
  return (
    <View
      style={{ gap: 6 }}
      onLayout={(event) => props.onInvalidLayout?.(event.nativeEvent.layout.y)}
    >
      <Text style={styles.label}>{props.label}</Text>
      {props.children}
      {props.hint ? <Text style={styles.muted}>{props.hint}</Text> : null}
    </View>
  );
}

function Check(props: {
  label: string;
  checked: boolean;
  error?: string;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <>
      <Pressable
        role="checkbox"
        aria-checked={props.checked}
        accessibilityState={{ checked: props.checked, disabled: props.disabled }}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? 'booking-terms-error' : undefined}
        accessibilityHint={props.error}
        disabled={props.disabled}
        accessibilityLabel={props.label}
        onPress={() => props.onChange(!props.checked)}
        style={styles.check}
      >
        <View
          style={[
            styles.box,
            props.checked && styles.boxOn,
            props.error && { borderColor: colors.danger },
          ]}
        >
          {props.checked ? (
            <Text aria-hidden style={styles.boxMark}>
              ✓
            </Text>
          ) : null}
        </View>
        <Text style={[styles.text, { flex: 1 }]}>{props.label}</Text>
      </Pressable>
      {props.error ? <ErrorText nativeID="booking-terms-error">! {props.error}</ErrorText> : null}
    </>
  );
}

const styles = StyleSheet.create({
  guestHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: -8,
  },
  guestTitle: {
    flexShrink: 1,
    fontSize: 13,
    textTransform: 'uppercase',
    color: colors.muted,
    letterSpacing: 0.6,
  },
  guestEdit: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  guestRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  guestAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestInitials: { fontWeight: '800', color: colors.card, fontSize: 17 },
  guestName: { fontWeight: '700', color: colors.ink, fontSize: 18 },
  screen: { padding: 20, gap: 14 },
  brand: { color: colors.accent, fontSize: 13, fontWeight: '700', letterSpacing: 2 },
  section: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  qrStaff: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  qrStaffText: { color: colors.ink, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  group: { color: colors.accent, fontSize: 13, fontWeight: '700', letterSpacing: 1, marginTop: 4 },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  strong: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  free: { color: colors.ink, fontSize: 13, fontWeight: '600', marginTop: 2 },
  big: { color: colors.ink, fontSize: 20, fontWeight: '700' },
  label: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  choiceDetails: { minWidth: 0, maxWidth: '100%', flexGrow: 1, flexShrink: 1, flexBasis: 124 },
  offer: { maxWidth: '100%' },
  choice: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
  },
  chevron: { color: colors.muted, fontSize: 22 },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  days: { gap: 8, paddingVertical: 2 },
  dayChip: {
    minWidth: 56,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  dayChipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  dayWeek: { fontSize: 12, color: colors.muted, textTransform: 'capitalize' },
  dayNumber: { fontSize: 18, fontWeight: '700', color: colors.ink },
  onText: { color: colors.card },
  input: {
    // Leave room for fractional scroll offsets when the keyboard shrinks the viewport.
    ...(Platform.OS === 'web' && { scrollMarginBlock: 8 }),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    color: colors.ink,
  },
  legalLink: { textDecorationLine: 'underline' },
  check: { minHeight: 44, flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  boxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  boxMark: { color: colors.card, fontSize: 14, fontWeight: '700' },
  doneBadge: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.success,
    minWidth: 52,
    minHeight: 52,
    borderRadius: 26,
  },
  doneMark: { fontSize: 28, color: colors.card },
});
