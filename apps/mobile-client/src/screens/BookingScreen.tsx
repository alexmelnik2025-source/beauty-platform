import { PhotoThumbnail, StaffPortfolio } from '../SalonPhotos';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  addDays,
  ApiError,
  newRequestKey,
  todayIn,
  type BookingConfirmed,
  ClientApi,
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
  checkContact,
  countdown,
  dayParts,
  legalUrl,
  manageUrl,
  filterLanguages,
  priceRows,
  speakingStaff,
  staffFor,
  type BookingPreset,
  type BookingStep,
  type ContactForm,
  type ContactProblem,
} from '../booking';
import { API_URL, WEB_URL } from '../config';
import { FormFeedback } from '../FormFeedback';
import { WishesPicker } from '../WishesPicker';
import { WishPhotosPicker } from '../WishPhotosPicker';
import { asksWishes, NO_WISHES, wishesToSend, type VisitWishes } from '../wishes';
import {
  errorText,
  formFailure,
  isCodeError,
  isNetworkError,
  validationField,
  wishFields,
  type FormFailure,
  type WishField,
} from '../errors';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { tokenStore } from '../storage';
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
import { DiscountedTime } from './DiscountedTime';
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
type CachedDay = { slots: Slot[]; loadedAt: number };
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
      await api.reserveByToken(manageToken, productId);
      confirmed++;
    } catch {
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
      const { slots } = await withNetworkTimeout(
        reader.availability(slug, {
          ...query,
          from: range[0]!,
          to: range[range.length - 1]!,
        }),
      );
      if (controller.signal.aborted) return;
      const grouped = new Map(slotsByDay(slots).map((day) => [day.date, day.slots]));
      const loadedAt = Date.now();
      for (const date of range) days.set(date, { slots: grouped.get(date) ?? [], loadedAt });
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

/**
 * Booking in the app, without an account: service → specialist (or anyone) → a free time,
 * held for 10 minutes → name, phone, email and the salon's booking rules → the code from the
 * email → booked. The same API and rules as the web booking page. "Book again" starts with the
 * same service and specialist (`preset`); "back" from there returns to where it was opened.
 */
export function BookingScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  /** Signed in: the email is filled in, and the visit appears in "My visits". */
  email?: string;
  signedIn: boolean;
  /** Start with this service (and specialist): "Book again" or "Book" on a loyalty card. */
  preset?: BookingPreset;
  onBack: () => void;
  /** After booking: to "My visits" (signed in) or to sign-in with this email. */
  onFinished: (email: string) => void;
}) {
  const { api, t, locale, salon } = props;
  const b = t.book;
  const [start] = useState(() => bookingStart(salon, props.preset));
  const [step, setStep] = useState<BookingStep>(start.step);
  const [serviceId, setServiceId] = useState(start.serviceId);
  const [staffId, setStaffId] = useState<string | undefined>(start.staffId);
  /** Task Q2: the specialist of the QR code the client scanned — "who" is settled, not "what". */
  const [qrStaffId, setQrStaffId] = useState(start.qrStaffId);
  const qrStaff = qrStaffId ? salon.staff.find((s) => s.id === qrStaffId) : undefined;
  /** Task 70c: a price line of several specialists — "any of these", or one picked over the times. */
  const [rowStaff, setRowStaff] = useState<string[]>([]);
  /** Came from a price line straight to the times: "back" returns to the price list. */
  const [fromList, setFromList] = useState(false);
  /** Task 80: the client's wishes, asked on the code step when the salon asks anything. */
  const [wishes, setWishes] = useState<VisitWishes>(NO_WISHES);
  /** Task Q5: "+ Dodaj życzenie" opens the wishes under "Potwierdź wizytę". */
  const [wishesOpen, setWishesOpen] = useState(false);
  /** Task 81: "Speaks EN" — only the specialists who speak the chosen language. */
  // Task 192: several languages at once (anyone speaking one of them).
  const [speaksOpen, setSpeaksOpen] = useState(false);
  const [speaks, setSpeaks] = useState<SpokenLanguage[]>([]);
  // Shown until the client picks something: the service or specialist is no longer online.
  const [gone, setGone] = useState(start.gone);
  const presetStep = props.preset && start.step !== 'service' ? start.step : null;
  const [selectedDay, setDay] = useState('');
  const selection = JSON.stringify([salon.slug, serviceId, staffId, rowStaff]);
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
    email: props.email ?? '',
    acceptTerms: false,
    marketingConsent: false,
  });
  const [code, setCode] = useState('');
  const [done, setDone] = useState<BookingConfirmed | null>(null);
  // Task 418: what "Udostępnij wizytę" says after it ran (copied, failed).
  const [shareInfo, setShareInfo] = useState('');
  const [invalidContact, setInvalidContact] = useState<ContactProblem | null>(null);
  const [codeError, setCodeError] = useState('');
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
  const productIds = props.preset?.productIds;
  const reservation = useRef<Promise<ProductReservationResult> | null>(null);
  const [products, setProducts] = useState<ProductReservationResult | null>(null);
  useEffect(() => {
    if (!done || !productIds?.length) return;
    let visible = true;
    // Reuse the pending result if the effect runs again; a second POST could reserve twice.
    reservation.current ??= reserveBookingProducts(api, done.manageToken, productIds);
    void reservation.current.then((result) => {
      if (visible) setProducts(result);
    });
    return () => {
      visible = false;
    };
  }, [done, api, productIds]);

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
  const from = useBookingDay(salon.timezone, step === 'staff' || step === 'time');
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
      setCode('');
      setPayNotice(null);
      setError(message);
      setStep('time');
    },
    [setError, reloadSlots],
  );

  // A lost confirmation can already have booked the visit. Keep its exact retry
  // available after expiry so the API can return the original result.
  const canExpire =
    (step === 'details' || step === 'code' || step === 'time') &&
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
    if (step === presetStep) props.onBack();
    else if (step === 'staff') setStep('service');
    else if (step === 'time') setStep(staffList.length > 1 && !fromList ? 'staff' : 'service');
    else if (step === 'details') setStep('time');
    else if (step === 'code') setStep('details');
    else props.onBack();
  }, [step, staffList.length, props, presetStep, fromList, currentNotice, setError]);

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
        const created = await api.hold(
          salon.slug,
          {
            serviceId,
            ...(staffId ? { staffId } : rowStaff.length > 1 ? { staffIds: rowStaff } : {}),
            start: slot.start,
            releaseHoldToken: attempt.releaseHoldToken,
          },
          attempt.key,
        );
        if (!created?.holdToken) throw new TypeError('Incomplete hold response');
        lastHoldAttempt.current = null;
        if (!mounted.current) {
          void api.releaseHold(created);
          return;
        }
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
      setInvalidContact(field === 'acceptTerms' ? 'terms' : field);
      setStep('details');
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
    setWishesOpen(true);
    return true;
  }

  async function sendCode() {
    if (!hold || submitting.current) return;
    setError('');
    setCodeError('');
    setInvalidContact(null);
    const checked = checkContact(form, dialForTimeZone(salon.timezone));
    if (!checked.ok) {
      setInvalidContact(checked.problem);
      setStep('details');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const sent = await api.sendBookingCode(hold, checked.contact, locale);
      if (sent === null) throw new TypeError('Incomplete code response');
      setForm((f) => ({ ...f, email: checked.contact.email }));
      setCode('');
      setStep('code');
    } catch (e) {
      if (afterBookingError(e, 'held') === 'pickTimeAgain') backToTimes(bookingErrorText(e, t));
      else contactError(e, () => void sendCode());
    } finally {
      setSubmitting(false);
    }
  }

  function showPayNotice(error: unknown, holdId: string): boolean {
    if (error instanceof ApiError && error.code === 'BOOKING_PAY_FIRST') {
      setPayNotice({ holdId, amount: paymentNoticeAmount(error.details) });
      return true;
    }
    if (!isNetworkError(error)) setPayNotice(null);
    return false;
  }

  /** Task 180e: signed in - no code; the visit is booked with the session's email. */
  async function confirmSignedIn(payNoticeAccepted = false) {
    if (!hold || submitting.current) return;
    setInvalidWish(undefined);
    setError('');
    setCodeError('');
    setInvalidContact(null);
    const checked = checkContact(form, dialForTimeZone(salon.timezone));
    if (!checked.ok) {
      setInvalidContact(checked.problem);
      setStep('details');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const { email: _email, ...contact } = checked.contact;
      const questions = salon.wishQuestions;
      const confirmed = await api.confirmBookingSignedIn(
        hold,
        contact,
        locale,
        asksWishes(questions) ? wishesToSend(wishes, questions) : undefined,
        payNoticeAccepted,
      );
      if (!confirmed?.appointment) throw new TypeError('Incomplete confirmation response');
      setDone(confirmed);
      setStep('done');
    } catch (e) {
      if (showPayNotice(e, hold.holdId)) return;
      if (afterBookingError(e, 'held') === 'pickTimeAgain') backToTimes(bookingErrorText(e, t));
      else if (!showWishError(e))
        contactError(e, () => void confirmSignedIn(payNoticeAccepted), true);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirm(payNoticeAccepted = false) {
    if (!hold || submitting.current) return;
    if (code.length !== 6) return setCodeError(t.signIn.badCode);
    setCodeError('');
    setInvalidWish(undefined);
    setSubmitting(true);
    setError('');
    try {
      const questions = salon.wishQuestions;
      const confirmed = await api.confirmBooking(
        hold,
        code,
        asksWishes(questions) ? wishesToSend(wishes, questions) : undefined,
        payNoticeAccepted,
      );
      if (!confirmed?.appointment) throw new TypeError('Incomplete confirmation response');
      setDone(confirmed);
      setStep('done');
    } catch (e) {
      if (showPayNotice(e, hold.holdId)) return;
      if (afterBookingError(e, 'held') === 'pickTimeAgain') backToTimes(bookingErrorText(e, t));
      else if (isCodeError(e)) setCodeError(bookingErrorText(e, t));
      else if (validationField(e, ['code'])) setCodeError(t.signIn.badCode);
      else if (!showWishError(e)) fail(e, () => void confirm(payNoticeAccepted), true);
    } finally {
      setSubmitting(false);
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
  const stepNames = [b.stepService, b.stepStaff, b.stepTime, b.stepDetails];
  const stepIndex = { service: 0, staff: 1, time: 2, details: 3, code: 3, done: 4 }[step];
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
    hold && hold.listPriceGrosze !== null
      ? formatPrice(hold.listPriceGrosze, hold.currency, locale)
      : undefined;
  const heldPrice = hold && formatPrice(hold.priceGrosze, hold.currency, locale);

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      {step !== 'done' ? (
        <View style={styles.top}>
          <Button kind="link" label={b.back} onPress={goBack} disabled={busy} />
        </View>
      ) : null}
      <Text style={styles.brand}>{salon.name.toUpperCase()}</Text>
      {step !== 'done' ? (
        <>
          <Heading>{b.title}</Heading>
          <View style={styles.progress} role="list" aria-label={b.title}>
            {stepNames.map((name, i) => (
              <Text
                key={name}
                role="listitem"
                aria-selected={i === stepIndex}
                style={[
                  styles.progressStep,
                  i < stepIndex && styles.progressDone,
                  i === stepIndex && styles.progressNow,
                ]}
              >
                {name}
              </Text>
            ))}
          </View>
        </>
      ) : null}

      {service && step !== 'service' && step !== 'done' ? (
        <Card>
          <Text style={styles.strong}>{service.name}</Text>
          <Text style={styles.muted}>
            {durationText(service.durationMinutes, t.units)} ·{' '}
            {step === 'staff' || !staffId
              ? servicePriceText(service, salon.currency, locale, b.priceFrom)
              : formatPrice(staffPrice(staffId), salon.currency, locale)}
            {step !== 'staff'
              ? ` · ${staffList.find((s) => s.id === staffId)?.displayName ?? (hold?.staffName || b.anyStaff)}`
              : ''}
          </Text>
        </Card>
      ) : null}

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
          <Text role="heading" aria-level={2} style={styles.section}>
            {b.pickService}
          </Text>
          {qrStaff ? (
            <View style={styles.qrStaff} testID="qr-staff">
              <Text style={styles.qrStaffText}>
                {fill(b.qrStaff, { name: qrStaff.displayName })}
              </Text>
              <Button kind="link" label={b.qrStaffAny} onPress={() => setQrStaffId(undefined)} />
            </View>
          ) : null}
          {salon.services.length === 0 ? <Text style={styles.muted}>{b.salonClosed}</Text> : null}
          {serviceGroups(salon).map((g, index, groups) => (
            <View key={g.id ?? 'other'} style={{ gap: 8 }}>
              {g.name || groups.length > 1 ? (
                <Text style={styles.group}>{g.name ?? b.otherServices}</Text>
              ) : null}
              {g.services.map((s) => {
                const titleID = `booking-service-${s.id}`;
                const rows = priceRows(salon, s.id);
                const doing = staffFor(salon, s.id);
                // Everyone at one price and length: one "All specialists" line.
                const allOneRow = rows.length === 1 && doing.length > 1;
                return (
                  <View key={s.id} style={{ gap: 2 }}>
                    <Choice
                      title={s.name}
                      titleID={titleID}
                      photoUrl={s.photoUrl}
                      meta={durationText(s.durationMinutes, t.units)}
                      right={servicePriceText(s, salon.currency, locale, b.priceFrom)}
                      onPress={() => pickService(s.id)}
                    />
                    {rows.map((r) => {
                      const names = allOneRow
                        ? b.allStaff
                        : r.staff.map((x) => x.displayName).join(', ');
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
                          style={({ pressed }) => [styles.priceRow, pressed && { opacity: 0.7 }]}
                        >
                          <Text style={[styles.text, styles.choiceDetails]}>{names}</Text>
                          <Text style={[styles.muted, styles.offer]}>{offer}</Text>
                          <Text style={styles.chevron}>›</Text>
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
          <Text role="heading" aria-level={2} style={styles.section}>
            {b.pickStaff}
          </Text>
          {languages.length > 0 ? (
            <Button
              kind="secondary"
              label={`${b.speaksFilter} ${speaksOpen ? '▴' : '▾'}${activeSpeaks.length ? ` (${activeSpeaks.length})` : ''}`}
              expanded={speaksOpen}
              onPress={() => setSpeaksOpen(!speaksOpen)}
            />
          ) : null}
          {languages.length > 0 && speaksOpen ? (
            <View style={styles.chips} accessibilityLabel={b.speaksFilter}>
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
            <Text role="status" style={styles.muted}>
              {b.noStaffForService}
            </Text>
          ) : null}
          {!hasStaff || activeSpeaks.length > 0 ? null : (
            <Choice
              title={b.anyStaff}
              meta={b.anyStaffHint}
              free={nearestFree(ANY_STAFF)}
              right={
                pricesDiffer && service
                  ? servicePriceText(service, salon.currency, locale, b.priceFrom)
                  : undefined
              }
              onPress={() => {
                // Refresh a failed or old hint before offering its times for booking.
                if (
                  result &&
                  (result.error ||
                    Array.from(result.days.values()).some(
                      (day) => Date.now() - day.loadedAt >= AVAILABILITY_TTL,
                    ))
                )
                  reloadSlots();
                setStaffId(undefined);
                setStep('time');
              }}
            />
          )}
          {shownStaff.map((s) => (
            <View key={s.id} style={{ gap: 6 }}>
              <Choice
                title={s.displayName}
                // Task 163: the specialist's languages at the choice, as on the site.
                meta={
                  [
                    specialtyText(s, t.specialty),
                    // Task 384: the specialist's stars, as on the salon cards of the catalogue.
                    ratingText(s, t.catalog.rating, locale) ?? '',
                    (s.languages ?? []).length > 0
                      ? `${b.speaksFilter}: ${(s.languages ?? []).map((l) => t.spoken[l]).join(', ')}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined
                }
                free={nearestFree(s.id)}
                right={
                  pricesDiffer ? formatPrice(staffPrice(s.id), salon.currency, locale) : undefined
                }
                onPress={() => {
                  setStaffId(s.id);
                  setStep('time');
                }}
              />
              <StaffPortfolio staff={s} t={t.salon} />
            </View>
          ))}
        </View>
      ) : null}

      {step === 'time' ? (
        <View style={{ gap: 12 }}>
          <Text role="heading" aria-level={2} style={styles.section}>
            {b.pickTime}
          </Text>
          {rowStaff.length > 1 ? (
            // Task 70c: the line's specialists over the times, "Any" first (as on Booksy).
            <View style={styles.chips} accessibilityLabel={b.pickStaff}>
              <Chip
                label={b.anyShort}
                pressed={!staffId}
                disabled={busy}
                onPress={() => filterStaff()}
              />
              {rowStaff.map((id) => {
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
            <Text style={styles.muted}>{b.noSlotsAtAll}</Text>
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
                <Text style={styles.muted}>{t.visit.loadingSlots}</Text>
              ) : null}
              {!heldOnDay && daySlots?.length === 0 ? (
                <Text style={styles.muted}>{b.noSlotsDay}</Text>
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
                    if (Date.parse(heldOnDay.expiresAt) <= Date.now()) backToTimes(b.HOLD_EXPIRED);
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
          {complete && serviceId ? (
            <WaitlistPanel
              key={`${serviceId}-${staffId ?? ''}`}
              api={api}
              t={t}
              locale={locale}
              salon={salon}
              serviceId={serviceId}
              staffId={staffId}
              freeDates={freeDates}
              signedIn={props.signedIn}
            />
          ) : null}
        </View>
      ) : null}

      {(step === 'details' || step === 'code') && hold ? (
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
          <HoldCountdown key={hold.holdId} expiresAt={hold.expiresAt} label={b.heldFor} />
          <View style={{ flexDirection: 'row', marginLeft: -8 }}>
            <Button
              kind="link"
              label={b.changeTime}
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

      {currentNotice && (step === 'details' || step === 'code') ? (
        <Card>
          <Text style={styles.section} accessibilityRole="alert">
            {b.payNotice}
          </Text>
          {currentNotice.amount ? (
            <Text style={styles.text}>
              {fill(b.payNoticeAmount, {
                sum: formatPrice(currentNotice.amount.value, currentNotice.amount.currency, locale),
              })}
            </Text>
          ) : null}
          <Button
            label={b.acceptPayNotice}
            busy={busy}
            onPress={() => void (step === 'details' ? confirmSignedIn(true) : confirm(true))}
          />
        </Card>
      ) : null}

      {step === 'details' && hold && !currentNotice ? (
        <View style={{ gap: 12 }}>
          <Text role="heading" aria-level={2} style={styles.section}>
            {b.yourDetails}
          </Text>
          <Field label={b.name}>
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
          <Field label={b.phone}>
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
          <Field label={b.email} hint={props.signedIn ? b.noCodeNeeded : b.emailHint}>
            <FieldInput
              accessibilityLabel={b.email}
              error={invalidContact === 'email' ? PROBLEM_TEXT.email(t) : undefined}
              // Task 180e: the email of the signed-in client - the visit goes to their account.
              editable={!props.signedIn && !busy}
              value={form.email}
              onChangeText={(value) => updateContact('email', value)}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              inputMode="email"
              style={styles.input}
            />
          </Field>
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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <Button
              kind="link"
              label={b.termsLink}
              onPress={() => void Linking.openURL(legalUrl(WEB_URL, locale, salon.slug, 'terms'))}
            />
            <Button
              kind="link"
              label={b.privacyLink}
              onPress={() => void Linking.openURL(legalUrl(WEB_URL, locale, salon.slug, 'privacy'))}
            />
          </View>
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
          {props.signedIn ? (
            <Button label={b.confirm} onPress={() => void confirmSignedIn()} busy={busy} />
          ) : (
            <Button label={b.sendCode} onPress={() => void sendCode()} busy={busy} />
          )}
          {props.signedIn &&
          (asksWishes(salon.wishQuestions) || service?.wishPhotos) &&
          !wishesOpen ? (
            <Button kind="link" label={t.wishStep.add} onPress={() => setWishesOpen(true)} />
          ) : null}
          {props.signedIn && wishesOpen && asksWishes(salon.wishQuestions) ? (
            <WishesPicker
              t={t}
              questions={salon.wishQuestions}
              value={wishes}
              invalid={invalidWish}
              disabled={busy}
              onChange={(value) => {
                if (busy) return;
                setWishes(value);
                setInvalidWish(undefined);
                setFailure(null);
              }}
            />
          ) : null}
          {props.signedIn && wishesOpen && service?.wishPhotos ? (
            <WishPhotosPicker key={hold.holdId} t={t} api={api} hold={hold} />
          ) : null}
        </View>
      ) : null}

      {step === 'code' && hold && !currentNotice ? (
        <View style={{ gap: 12 }}>
          <Text role="heading" aria-level={2} style={styles.section}>
            {b.codeTitle}
          </Text>
          <Text style={styles.text}>{fill(b.codeLead, { email: form.email })}</Text>
          <FieldInput
            accessibilityLabel={b.codeTitle}
            error={codeError}
            placeholder="000000"
            placeholderTextColor={colors.line}
            value={code}
            editable={!busy}
            onChangeText={(v) => {
              setCodeError('');
              setFailure(null);
              setCode(v.replace(/\D/g, '').slice(0, 6));
            }}
            onSubmitEditing={() => void confirm()}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            inputMode="numeric"
            maxLength={6}
            style={[styles.input, styles.code]}
          />
          <Button
            label={b.confirm}
            onPress={() => void confirm()}
            busy={busy}
            disabled={code.length !== 6}
          />
          <Button kind="link" label={b.resend} disabled={busy} onPress={() => void sendCode()} />
          {/* Task Q5: the optional wishes are folded under the button, sent with the visit. */}
          {(asksWishes(salon.wishQuestions) || service?.wishPhotos) && !wishesOpen ? (
            <Button kind="link" label={t.wishStep.add} onPress={() => setWishesOpen(true)} />
          ) : null}
          {wishesOpen && asksWishes(salon.wishQuestions) ? (
            <WishesPicker
              t={t}
              questions={salon.wishQuestions}
              value={wishes}
              invalid={invalidWish}
              disabled={busy}
              onChange={(value) => {
                if (busy) return;
                setWishes(value);
                setInvalidWish(undefined);
                setFailure(null);
              }}
            />
          ) : null}
          {wishesOpen && service?.wishPhotos ? (
            <WishPhotosPicker key={hold.holdId} t={t} api={api} hold={hold} />
          ) : null}
        </View>
      ) : null}

      {step === 'done' && done ? (
        <View style={{ gap: 14 }}>
          <View style={styles.doneBadge} aria-hidden>
            <Text style={styles.doneMark}>✓</Text>
          </View>
          {/* Task 161b: the salon's cancellation guard asks it to accept this visit first. */}
          <Heading>{done.appointment.awaitingApproval ? b.doneTitleWaiting : b.doneTitle}</Heading>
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
                      fill(t.visitProducts.reserveUnconfirmed, { n: String(products.unconfirmed) }),
                  ]
                    .filter(Boolean)
                    .join(' ')
                : t.visitProducts.reserving}
            </Text>
          ) : null}
          {!done.appointment.awaitingApproval ? (
            <Button
              label={t.visit.addToCalendar}
              onPress={() =>
                void Linking.openURL(
                  `${API_URL}/v1/public/appointments/${encodeURIComponent(done.manageToken)}/calendar.ics`,
                ).catch(() => setError(t.error.network))
              }
            />
          ) : null}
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
          {props.signedIn ? (
            <>
              <Text style={styles.text}>{b.inVisits}</Text>
              <Button kind="link" label={b.toVisits} onPress={() => props.onFinished(form.email)} />
            </>
          ) : (
            <>
              <Text style={styles.text}>{b.signInLead}</Text>
              <Button
                kind="link"
                label={b.signInButton}
                onPress={() => props.onFinished(form.email)}
              />
              <Button
                kind="link"
                label={b.manage}
                onPress={() => void Linking.openURL(manageUrl(WEB_URL, locale, done.manageToken))}
              />
            </>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const SlotList = memo(function SlotList({
  slots,
  slotPrices,
  locale,
  currency,
  t,
  busy,
  holdingSlot,
  pickTime,
}: {
  slots?: Slot[];
  slotPrices: Map<string, number>;
  locale: Locale;
  currency: string;
  t: Dictionary;
  busy: boolean;
  holdingSlot: Slot | null;
  pickTime: (slot: Slot) => void;
}) {
  const parts = useMemo(() => dayParts(slots ?? []), [slots]);
  return (
    <>
      {parts.map((p) => (
        <View key={p.part} style={{ gap: 6 }}>
          <Text style={styles.muted}>{t.book[p.part]}</Text>
          <View style={styles.times}>
            {p.slots.map((slot) => {
              const select = () => void pickTime(slot);
              if (!slot.discountPercent) {
                return (
                  <Chip
                    key={slot.start}
                    label={slot.time}
                    pressed={holdingSlot?.start === slot.start}
                    disabled={busy}
                    onPress={select}
                  />
                );
              }
              const prices = new Set(slot.staffIds.map((id) => slotPrices.get(id)));
              const listPrice = prices.size === 1 ? prices.values().next().value : undefined;
              return (
                <DiscountedTime
                  key={slot.start}
                  time={slot.time}
                  percent={slot.discountPercent}
                  disabled={busy}
                  labels={t.visit}
                  listPrice={listPrice ? formatPrice(listPrice, currency, locale) : undefined}
                  onPress={select}
                />
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
});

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
  title: string;
  titleID?: string;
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
      accessibilityLabel={[props.title, props.meta, props.free, props.right]
        .filter(Boolean)
        .join(', ')}
      onPress={props.onPress}
      style={({ pressed }) => [styles.choice, pressed && { opacity: 0.7 }]}
    >
      {props.photoUrl ? <PhotoThumbnail url={props.photoUrl} size="service" /> : null}
      <View style={styles.choiceDetails}>
        <Text nativeID={props.titleID} style={styles.strong}>
          {props.title}
        </Text>
        {props.meta ? <Text style={styles.muted}>{props.meta}</Text> : null}
        {props.free ? <Text style={styles.free}>{props.free}</Text> : null}
      </View>
      {props.right ? <Text style={[styles.strong, styles.offer]}>{props.right}</Text> : null}
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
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
          {props.checked ? <Text style={styles.boxMark}>✓</Text> : null}
        </View>
        <Text style={[styles.text, { flex: 1 }]}>{props.label}</Text>
      </Pressable>
      {props.error ? <ErrorText nativeID="booking-terms-error">! {props.error}</ErrorText> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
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
  progress: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  progressStep: {
    flexGrow: 1,
    maxWidth: '100%',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    color: colors.muted,
    paddingVertical: 6,
    borderBottomWidth: 3,
    borderBottomColor: colors.line,
  },
  progressDone: { color: colors.ink, borderBottomColor: colors.accent },
  progressNow: { color: colors.ink, borderBottomColor: colors.ink },
  choiceDetails: { minWidth: 0, maxWidth: '100%', flexGrow: 1, flexShrink: 1, flexBasis: 124 },
  offer: { maxWidth: '100%' },
  choice: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 14,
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
  onText: { color: '#fff' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    color: colors.ink,
  },
  code: { fontSize: 28, letterSpacing: 8, textAlign: 'center' },
  check: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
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
  boxMark: { color: '#fff', fontSize: 14, fontWeight: '700' },
  doneBadge: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1e6b3a',
    minWidth: 52,
    minHeight: 52,
    borderRadius: 26,
  },
  doneMark: { fontSize: 28, color: '#fff' },
});
