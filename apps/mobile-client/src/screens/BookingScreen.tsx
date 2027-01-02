import { ServiceCard } from './ServiceCard';
import { ExampleCard } from './invib/ExampleCard';
import { VisitBonus } from './booking/VisitBonus';
import { staffLanguageCodes } from '../staffLanguageCodes';
import { choiceLabel, filterLabel } from './clientAccessibility';
import { PhotoThumbnail, StaffPortfolio } from '../SalonPhotos';
import { forgetNearestTimes } from '../nearestTimes';
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  addDays,
  ApiError,
  newRequestKey,
  todayIn,
  type BookingConfirmed,
  ClientApi,
  MAX_WISH_PHOTOS,
  type ClientPerson,
  type Hold,
  type Locale,
  type PublicLocation,
  type Slot,
  type SpokenLanguage,
  type TimeAlternatives,
} from '../api';
import {
  afterBookingError,
  BOOKING_DAYS,
  bookingStart,
  bookingSteps,
  checkContact,
  DAYS_AT_ONCE,
  legalUrl,
  filterLanguages,
  openDays,
  priceRows,
  quickTime,
  speakingStaff,
  staffFor,
  type BookingPreset,
  type BookingStep,
  type ContactForm,
  type ContactProblem,
} from '../booking';
import {
  changeSelection,
  loadBookingProducts,
  refreshSelection,
  sameBookingContact,
  switchBookingAccount,
  type BookingSelection,
} from '../bookingProducts';
import { bookingProductsWords } from './bookingProductsWords';
import { useSalonMarket } from '../clientMarket';
import { BookingProductsCard } from './BookingProductsCard';
import { API_URL, WEB_URL } from '../config';
import { FormFeedback } from '../FormFeedback';
import { WishesPicker } from '../WishesPicker';
import { WishPhotosPicker } from '../WishPhotosPicker';
import {
  answeredWishChoices,
  asksWishes,
  NO_WISHES,
  wishesChanged,
  wishesSummary,
  wishesToSend,
  type VisitWishes,
} from '../wishes';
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
import { SignInForm } from './SignInScreen';
import { bookingRulesStore, tokenStore } from '../storage';
import { paymentNoticeAmount } from '../paymentNotice';
import { withTax } from '../clientTax';
import {
  ANY_STAFF,
  dayChip,
  formatInstant,
  formatDay,
  formatPrice,
  servicePriceText,
  nearestByStaff,
  nearestText,
  ratingText,
  salonAddress,
  slotsByDay,
} from '../format';
import { fill, type Dictionary } from '../i18n';
import { dialForTimeZone, formatPhone } from '../phone';
import { durationText, serviceGroups, specialtyText } from '../salon';
import { Button, Card, Chip, colors, ErrorText, FieldInput, Pressable } from '../ui';
import { bookingAttempt, endBookingAttempt, reportStep } from '../bookingFunnel';
import { BookingDone } from './booking/BookingDone';
import { LostTime, type OtherTime } from './booking/LostTime';
import { lostWords } from './booking/lostWords';
import { GuestCode, RESEND_MS } from './booking/GuestCode';
import { guestWords } from './booking/guestWords';
import { HeldVisit, HoldCountdown } from './booking/HeldVisit';
import { heldTooLong, HoldExtend } from './booking/HoldExtend';
import { useAnnounceSelection } from './booking/useAnnounceSelection';
import { StepFooter, StepHeader } from './booking/BookingStepLayout';
import { SlotList } from './booking/SlotList';
import { SummaryRows, type SummaryRow } from './booking/SummaryRows';
import { summaryWords } from './booking/summaryWords';
import { walletWords } from './walletWords';
import { productCount } from './marketWords';
import { PromoCard } from './booking/PromoCode';
import { isPromoError, promoDiscount, promoWords } from './booking/promoWords';
import { useHoldPromo } from './booking/useHoldPromo';
import { QuickPayment, QuickVisit } from './booking/QuickSummary';
import { rebookWords } from './rebookWords';
import { visitCardWords } from './visitCardWords';
import { WishesRow } from './VisitWishes';
import { WaitlistPanel } from './WaitlistPanel';
import { clockText } from '../us';
import { themedStyles, useBranded, useTheme } from '../theme';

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
type AvailabilityQuery = Omit<Parameters<ClientApi['availability']>[1], 'to'>;
type ProductReservationResult = { confirmed: number; unconfirmed: number };
type ProductQuantity = { productId: string; quantity: number };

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

/** The time itself is gone, not the client's tries at the code. */
function isTimeLost(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.code === 'SLOT_TAKEN' || error.code === 'HOLD_EXPIRED' || error.code === 'NOT_FOUND')
  );
}

/** From the lost time to the end of the visit, within the day; at least the 30 minutes asked for. */
export function lostWindow(time: string, duration: number): { from: string; to: string } {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  const end = Math.min(23 * 60 + 59, hours * 60 + minutes + Math.max(30, duration));
  const two = (value: number) => String(value).padStart(2, '0');
  return { from: time, to: `${two(Math.floor(end / 60))}:${two(end % 60)}` };
}

/**
 * The products sent with the booking, so that the salon's letter about it lists them all;
 * undefined when there are none or more than one booking may carry.
 */
export function productsToSend(productIds: string[]): ProductQuantity[] | undefined {
  const items = new Map<string, number>();
  for (const id of productIds) items.set(id, (items.get(id) ?? 0) + 1);
  const quantities = [...items.values()];
  if (!items.size || items.size > 10 || Math.max(...quantities) > 10) return undefined;
  return [...items].map(([productId, quantity]) => ({ productId, quantity }));
}

/** Pieces the booking itself did not put aside are asked for one by one. */
export async function finishBookingProducts(
  api: Pick<ClientApi, 'reserveByToken'>,
  booked: Pick<BookingConfirmed, 'manageToken' | 'products'>,
  productIds: string[],
): Promise<ProductReservationResult> {
  const reserved = new Map(
    booked.products?.map((p) => [p.productId, p.status === 'reserved' ? p.quantity : 0]),
  );
  const rest = productIds.filter((id) => {
    const left = reserved.get(id) ?? 0;
    if (left) reserved.set(id, left - 1);
    return !left;
  });
  const result = await reserveBookingProducts(api, booked.manageToken, rest);
  return { ...result, confirmed: result.confirmed + productIds.length - rest.length };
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

function useBookingTimes(
  slug: string,
  query: AvailabilityQuery | null,
  count: number,
  preferredDay: string,
) {
  const [cache, setCache] = useState(() => new Map<string, Map<string, CachedDay>>());
  const reload = useCallback(() => setCache(new Map()), []);
  const dates = useMemo(
    () => (query ? Array.from({ length: count }, (_, i) => addDays(query.from, i)) : []),
    [query, count],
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
        while (i < dates.length && i - first < DAYS_AT_ONCE && !days.has(dates[i]!)) i++;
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

const BookingDay = memo(function BookingDay({
  date,
  locale,
  timeZone,
  on,
  busy,
  onSelect,
}: {
  date: string;
  locale: Locale;
  timeZone: string;
  on: boolean;
  busy: boolean;
  onSelect: (date: string) => void;
}) {
  useTheme();
  const styles = useBranded(sheet);
  const chip = dayChip(date, locale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={formatDay(date, locale, timeZone)}
      aria-pressed={on}
      accessibilityState={{ selected: on, disabled: busy }}
      disabled={busy}
      onPress={() => onSelect(date)}
      style={[styles.dayChip, on && styles.dayChipOn]}
    >
      <Text style={[styles.dayWeek, on && styles.onText]}>{chip.weekday}</Text>
      <Text style={[styles.dayNumber, on && styles.onText]}>{chip.day}</Text>
    </Pressable>
  );
});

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
  /** The booked visit is new or changed: the list of visits must be read again. */
  onChanged: () => void;
}) {
  const styles = useBranded(sheet);
  const { api, t, locale, salon } = props;
  const b = t.book;
  const [start] = useState(() => bookingStart(salon, props.preset));
  /** "Book again" with a time: it is held at once, and the summary is the only step. */
  // From the search a guest's time is held at once too; the contact details then come as usual.
  const [firstTime] = useState(() =>
    quickTime(
      start,
      props.preset,
      Boolean(props.person || props.preset?.holdForGuest),
      salon.timezone,
    ),
  );
  const [chosenTime] = useState(() => (props.person ? firstTime : undefined));
  const [quick, setQuick] = useState(Boolean(chosenTime));
  const [chosenStep, setStep] = useState<BookingStep | 'summary' | 'wishes' | 'lost'>(
    chosenTime ? 'summary' : start.step,
  );
  /** The specialist is a step of this booking, not settled by the service or the link. */
  const [asksStaff, setAsksStaff] = useState(start.step === 'staff');
  const [serviceId, setServiceId] = useState(start.serviceId);
  const [staffId, setStaffId] = useState<string | undefined>(start.staffId);
  /** Task Q2: the specialist of the QR code the client scanned — "who" is settled, not "what". */
  const [qrStaffId, setQrStaffId] = useState(start.qrStaffId);
  const qrStaff = qrStaffId ? salon.staff.find((s) => s.id === qrStaffId) : undefined;
  const [changeStaff, setChangeStaff] = useState(false);
  const questions = salon.wishQuestions;
  const hasQuestions = asksWishes(questions);
  /** The answers of the last visit that the salon still asks for. */
  const [lastWishes] = useState<VisitWishes>(() =>
    chosenTime && props.preset?.wishes && asksWishes(questions)
      ? wishesToSend(props.preset.wishes, questions)
      : NO_WISHES,
  );
  const [wishes, setWishes] = useState<VisitWishes>(lastWishes);
  const [photosOpen, setPhotosOpen] = useState(false);
  // N24: the work the client came from goes only to the specialist who made it.
  const [exampleLeftOut, setExampleLeftOut] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  /** The row of the summary whose content is open under the list. */
  const [openRow, setOpenRow] = useState<'products' | 'code' | null>(null);
  const [freeBonus, setFreeBonus] = useState(0);
  /** Task 81: "Speaks EN" — only the specialists who speak the chosen language. */
  // Task 192: several languages at once (anyone speaking one of them).
  const [speaksOpen, setSpeaksOpen] = useState(false);
  const [speaks, setSpeaks] = useState<SpokenLanguage[]>([]);
  // Shown until the client picks something: the service or specialist is no longer online.
  const [gone, setGone] = useState(start.gone);
  const presetStep = props.preset && start.step !== 'service' ? start.step : null;
  const [selectedDay, setDay] = useState('');
  /** "3:30 PM" at a US salon; the API still gets "15:30". */
  const clock = (time: string) => clockText(time, locale, salon.timezone);
  const selection = JSON.stringify([salon.slug, serviceId, staffId]);
  const [bonus, setBonus] = useState<{ id: string; amount: number }>();
  const [hold, setHold] = useState<(Hold & { selection: string }) | null>(null);
  const [holdingSlot, setHoldingSlot] = useState<Slot | null>(null);
  const [payNotice, setPayNotice] = useState<{
    holdId: string;
    amount: ReturnType<typeof paymentNoticeAmount>;
  } | null>(null);
  const currentNotice = hold && hold.holdId === payNotice?.holdId ? payNotice : null;
  const work = props.preset?.invibWork;
  const example = work && hold?.staffId === work.staffId && !exampleLeftOut ? work : undefined;
  const [form, setForm] = useState<ContactForm>({
    name: '',
    phone: `+${dialForTimeZone(salon.timezone)} `,
    email: props.person?.email ?? '',
    acceptTerms: false,
    marketingConsent: false,
  });
  const { person, onSessionEnded } = props;
  // A guest signs in during booking. Keep this booking free of personal suggestions.
  const [initialPersonId] = useState(person?.id);
  /** Not signed in from the start: the details come after the time, and the code books the visit. */
  const guest = !person && !initialPersonId;
  const guestText = guestWords[locale];
  const [guestCode, setGuestCode] = useState('');
  const [codeError, setCodeError] = useState('');
  /** The code on its way: for this held time and these details. */
  const [sentCode, setSentCode] = useState<{ about: string; email: string; at: number } | null>(
    null,
  );
  const [savedContact, setSavedContact] =
    useState<Awaited<ReturnType<ClientApi['clientContact']>>>();
  const [choice, setChoice] = useState<BookingSelection>({
    items: null,
    ids: [],
    personalIds: [],
    removed: [],
  });
  const [ready, setReady] = useState(false);
  /** The account has no usable name or phone: the details are a step of this booking. */
  const [asksDetails, setAsksDetails] = useState(false);
  // Read when the time is held: the profile may have come while the hold was on its way.
  const asksNow = useRef(false);
  /** The details are open to be corrected, and lead back to the summary. */
  const [correcting, setCorrecting] = useState(false);
  // The wishes are a row of the summary; a guest opens them from the details, and goes back there.
  const afterWishes = guest ? 'details' : 'summary';
  // Known details have nothing to fill in. While they load, the step waits with the held time.
  const step =
    chosenStep === 'details' && ready && !asksDetails && !correcting ? 'summary' : chosenStep;
  const [acceptedBefore, setAcceptedBefore] = useState(false);
  const [termsRejected, setTermsRejected] = useState(false);
  const needsTerms = termsRejected || (!!currentNotice && !acceptedBefore);
  const [profileError, setProfileError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  // The session may end in the middle: the same client finds the contacts as they typed them.
  const formOwner = useRef<string>(undefined);
  const typedForm = useEffectEvent((id: string) => (formOwner.current === id ? form : undefined));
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
        if (person.id !== initialPersonId) setChoice(switchBookingAccount);
        const name = typeof contact.name === 'string' ? contact.name : '';
        const phone = typeof contact.phone === 'string' ? contact.phone : '';
        // A malformed identity must not match prior purchases after the client edits it.
        const badName = contact.name != null && !name.trim();
        const badPhone = contact.phone != null && !phone.trim();
        setSavedContact(badName || badPhone ? undefined : contact);
        const dial = dialForTimeZone(salon.timezone);
        const typed = typedForm(person.id);
        const known: ContactForm = typed ?? {
          name,
          phone: formatPhone(phone) || `+${dial} `,
          email: person.email,
          acceptTerms: false,
          marketingConsent: false,
        };
        setForm(known);
        formOwner.current = person.id;
        const incomplete = !checkContact({ ...known, acceptTerms: true }, dial).ok;
        asksNow.current = incomplete || (!!typed && asksNow.current);
        setAsksDetails(asksNow.current);
        setCorrecting(false);
        // Another account signed in on a later step.
        if (incomplete)
          setStep((current) =>
            current === 'wishes' || current === 'summary' ? 'details' : current,
          );
        setAcceptedBefore(accepted);
        setTermsRejected(false);
        setInvalidContact(typed ? null : badName ? 'name' : badPhone ? 'phone' : null);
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
  }, [api, person, initialPersonId, salon.slug, salon.timezone, onSessionEnded, attempt]);
  const [done, setDone] = useState<BookingConfirmed | null>(null);
  const [invalidContact, setInvalidContact] = useState<ContactProblem | null>(null);
  const [failure, setFailure] = useState<(FormFailure & { confirmationPending?: boolean }) | null>(
    null,
  );
  const [invalidWish, setInvalidWish] = useState<WishField>();
  const lostSearch = useRef<symbol | null>(null);
  const selectDay = useCallback((date: string) => {
    lostSearch.current = null;
    setFailure(null);
    setDay(date);
  }, []);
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
  const { items, ids: selectedIds, removed } = choice;
  const presetIds = props.preset?.productIds;
  const productIds = presetIds?.length ? presetIds : selectedIds;
  const [productError, setProductError] = useState<{ cause: unknown } | null>(null);
  const [productAttempt, setProductAttempt] = useState(0);
  const offerProducts = !presetIds?.length && !props.preset?.productsSavedForNext;
  const loadProducts =
    offerProducts &&
    (guest
      ? step === 'details' || step === 'code'
      : ready && !!person && (step === 'wishes' || step === 'summary'));
  const { country, ready: marketReady } = useSalonMarket(loadProducts);
  const includeHistory =
    loadProducts &&
    !!person &&
    person.id === initialPersonId &&
    !!savedContact &&
    sameBookingContact(savedContact, form, dialForTimeZone(salon.timezone));
  // Hide personal grouping immediately, even while the catalog is refreshing or offline.
  const suggestions =
    !includeHistory && items?.previous.length
      ? { ...items, previous: [], other: [...items.previous, ...items.other] }
      : items;
  useEffect(() => {
    setProductError(null);
    if (!loadProducts || !marketReady) return;
    const controller = new AbortController();
    // Load independently of confirmation. Changing steps or replacing a hold keeps the selection.
    void loadBookingProducts(api, salon.slug, includeHistory, controller.signal, country).then(
      (items) => {
        if (!controller.signal.aborted) setChoice((current) => refreshSelection(current, items));
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setProductError({ cause });
      },
    );
    return () => controller.abort();
  }, [api, salon.slug, loadProducts, marketReady, country, includeHistory, productAttempt]);
  const reservation = useRef<Promise<ProductReservationResult> | null>(null);
  const [products, setProducts] = useState<ProductReservationResult | null>(null);
  /** What a confirmation without an answer carried: its retry must be the same request. */
  const sentProducts = useRef<{ holdId: string; items?: ProductQuantity[] } | null>(null);
  useEffect(() => {
    if (!done || !productIds?.length) return;
    let visible = true;
    // Reuse the pending result if the effect runs again; a second POST could reserve twice.
    reservation.current ??= finishBookingProducts(api, done, productIds);
    void reservation.current.then(
      (result) => {
        if (visible) setProducts(result);
      },
      () => {
        if (!visible) return;
        setProducts({ confirmed: 0, unconfirmed: productIds.length });
        onSessionEnded();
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
  const ownPrice = (id: string | undefined) =>
    salon.staff.find((s) => s.id === id)?.prices.find((p) => p.serviceId === serviceId);
  const staffPrice = (id: string): number => ownPrice(id)?.priceGrosze ?? service?.priceGrosze ?? 0;
  const staffDuration = (id: string | undefined): number =>
    ownPrice(id)?.durationMinutes ?? service?.durationMinutes ?? 0;

  // The staff hints and "any specialist" use exactly the same availability query.
  const from = useBookingDay(
    salon.timezone,
    (!!person || guest) && (step === 'staff' || step === 'time'),
  );
  // Every day the salon is open for booking: the first weeks at once, the rest as the client goes on.
  const allDays = openDays(salon);
  const firstDays = Math.min(BOOKING_DAYS, allDays);
  const [reach, setReach] = useState(firstDays);
  const hasStaff = staffList.length > 0;
  const selectedStaff = step === 'time' ? staffId : undefined;
  const query = useMemo(
    () =>
      from && hasStaff
        ? {
            serviceId,
            staffId: selectedStaff,
            from,
          }
        : null,
    [serviceId, selectedStaff, from, hasStaff],
  );
  const {
    dates,
    result,
    reload: reloadSlots,
  } = useBookingTimes(
    salon.slug,
    query,
    step === 'time' ? Math.min(allDays, Math.max(firstDays, reach)) : firstDays,
    step === 'time' ? selectedDay : '',
  );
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
    return nearestText(
      nearest.get(id),
      { today, tomorrow: addDays(today, 1) },
      b,
      locale,
      salon.timezone,
    );
  }

  const backToTimes = useCallback(
    (message: string) => {
      reloadSlots();
      setHold(null);
      setPayNotice(null);
      setCorrecting(false);
      setError(message);
      setStep('time');
    },
    [setError, reloadSlots],
  );

  /** The chosen time is taken: what else there is. */
  const [lost, setLost] = useState<{ found: TimeAlternatives; staffId?: string } | null>(null);
  /** true = the screen with other times is open; otherwise the ordinary times are as good. */
  const offerOthers = useCallback(
    async (start: string, who: string | undefined, holdToken?: string, ended = false) => {
      const search = Symbol();
      lostSearch.current = search;
      try {
        const found = await withNetworkTimeout(
          api.alternatives(salon.slug, {
            serviceId,
            ...(who ? { staffId: who } : {}),
            start,
            ...(holdToken ? { holdToken } : {}),
          }),
        );
        if (lostSearch.current !== search) return false;
        if (!found?.lost || !Array.isArray(found.nearest) || !Array.isArray(found.sameHour))
          return false;
        // A time that only ran out can be taken again from the ordinary list.
        if (ended && found.stillFree) return false;
        setLost({ found, staffId: who });
        setFailure(null);
        // The client may have gone on meanwhile.
        setStep((now) => (ended && now !== 'time' ? now : 'lost'));
        return true;
      } catch {
        return false;
      }
    },
    [api, salon.slug, serviceId],
  );
  useEffect(
    () => () => {
      lostSearch.current = null;
    },
    [],
  );
  /** The held time ended or was taken. Back to the times, and to the others when it is gone. */
  const loseTime = useCallback(
    (error: unknown, message: string) => {
      const was = holdRef.current;
      backToTimes(message);
      if (was && afterBookingError(error, 'held') === 'pickTimeAgain' && isTimeLost(error))
        void offerOthers(was.start, staffId, was.holdToken, true);
    },
    [backToTimes, offerOthers, staffId],
  );

  const promo = useHoldPromo({
    api,
    hold,
    personId: person?.id,
    linkCode: props.preset?.promoCode,
    active: step === 'summary' && ready,
    t,
    locale,
    onSessionEnded,
    onHoldLost: (error) => loseTime(error, bookingErrorText(error, t)),
  });
  const { quote } = promo;
  // The server quotes bonuses only for the price without the code. The same share of the new
  // price is always within its limits.
  const fitBonus = (amount: number) =>
    quote && hold ? Math.floor((amount * quote.totalGrosze) / hold.priceGrosze) : amount;

  // A lost confirmation can already have booked the visit. Keep its exact retry
  // available after expiry so the API can return the original result.
  // While "Extend" is on its way, its answer decides whether the time is gone.
  const [extending, setExtending] = useState(false);
  const canExpire =
    (step === 'details' ||
      step === 'code' ||
      step === 'wishes' ||
      step === 'summary' ||
      step === 'time') &&
    !busy &&
    !extending &&
    !failure?.confirmationPending;
  useEffect(() => {
    if (!hold || !canExpire) return;
    const timer = setTimeout(
      () => loseTime(new ApiError(410, 'Hold expired', 'HOLD_EXPIRED'), b.HOLD_EXPIRED),
      Math.max(0, Date.parse(hold.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [hold, canExpire, loseTime, b.HOLD_EXPIRED]);

  // Leaving the booking gives the held time back to the salon.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (holdRef.current && !doneRef.current)
        void api.releaseHold(holdRef.current).finally(() => forgetNearestTimes(api));
    };
  }, [api]);

  const goBack = useCallback(() => {
    if (submitting.current) return;
    setError('');
    if (currentNotice) {
      setPayNotice(null);
      return;
    }
    if (step === 'lost') setStep('time');
    else if (guest && (step === 'code' || step === 'wishes')) setStep('details');
    else if (person && step === 'wishes') setStep('summary');
    else if (quick && person && step === 'time' && hold) setStep('summary');
    else if (quick && step === 'details' && correcting) {
      setCorrecting(false);
      setStep('summary');
    } else if (quick && step === 'summary' && asksDetails) setStep('details');
    else if (quick || (!person && !guest) || step === presetStep) props.onBack();
    else if (step === 'staff') setStep('service');
    else if (step === 'time') {
      const toStaff = staffList.length > 1 || presetStep === 'staff';
      if (toStaff) setAsksStaff(true);
      setStep(toStaff ? 'staff' : 'service');
    } else if (step === 'details') {
      setCorrecting(false);
      setStep(correcting ? 'summary' : 'time');
    } else if (step === 'summary') setStep(asksDetails ? 'details' : 'time');
    else props.onBack();
  }, [
    step,
    quick,
    hold,
    asksDetails,
    correcting,
    staffList.length,
    props,
    person,
    guest,
    presetStep,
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

  function pickService(id: string) {
    setQuick(false);
    setServiceId(id);
    setError('');
    setGone(undefined);
    const who = staffFor(salon, id);
    // Task Q2: the specialist of the QR code does this service → straight to their times.
    if (qrStaff && who.some((s) => s.id === qrStaff.id)) {
      setStaffId(qrStaff.id);
      setAsksStaff(false);
      setStep('time');
      return;
    }
    // With one specialist there is nothing to choose.
    setAsksStaff(who.length !== 1);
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
    held: (Hold & { selection: string }) | null;
  } | null>(null);
  const pickTime = useCallback(
    async function pickTime(slot: Slot, who = staffId) {
      if (submitting.current) return;
      lostSearch.current = null;
      const selection = JSON.stringify([salon.slug, serviceId, who]);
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
              held: hold,
            };
      lastHoldAttempt.current = attempt;
      // The server releases the previous hold before it tries the replacement.
      setHold(null);
      try {
        const request = api.hold(
          salon.slug,
          {
            serviceId,
            ...(who ? { staffId: who } : {}),
            start: slot.start,
            releaseHoldToken: attempt.held?.holdToken,
            attemptId: bookingAttempt(salon.slug),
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
        setStaffId(who);
        setHold({ ...created, selection });
        setPhotoCount(0);
        setDay(created.date);
        setStep(quick && !asksNow.current ? 'summary' : 'details');
      } catch (e) {
        if (!isNetworkError(e) && !(e instanceof ApiError && e.code === 'REQUEST_IN_PROGRESS')) {
          lastHoldAttempt.current = null;
        }
        if (!mounted.current) return;
        // The time from the card cannot be had: its day and the others are on the step of times.
        if (quick) {
          setDay(slot.date);
          setStep('time');
        } else if (slot === firstTime) setDay(slot.date);
        if (e instanceof ApiError && e.status === 401) return onSessionEnded();
        const { held } = attempt;
        if (held && heldTooLong(e)) {
          // This time cannot be held anew, but the client still has it: back to finishing it.
          setHold(held);
          if (held.selection === selection && Date.parse(held.expiresAt) > Date.now()) {
            setError(b.extendRefused);
            setStep('details');
            return;
          }
        }
        const taken = afterBookingError(e) === 'reloadTimes';
        if (taken) {
          reloadSlots();
          forgetNearestTimes(api);
          if (!heldTooLong(e) && (await offerOthers(slot.start, who, held?.holdToken))) return;
          if (!mounted.current) return;
        }
        fail(e, () => void pickTime(slot, who));
      } finally {
        setHoldingSlot(null);
        setSubmitting(false);
      }
    },
    [
      api,
      salon.slug,
      offerOthers,
      serviceId,
      staffId,
      hold,
      quick,
      firstTime,
      reloadSlots,
      setError,
      setSubmitting,
      fail,
      b.extendRefused,
      onSessionEnded,
    ],
  );
  const holdChosenTime = useEffectEvent((slot: Slot) => void pickTime(slot));
  const quickStarted = useRef(false);
  useEffect(() => {
    if (!firstTime || quickStarted.current) return;
    quickStarted.current = true;
    holdChosenTime(firstTime);
  }, [firstTime]);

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
      } else setCorrecting(true);
      setInvalidContact(field === 'acceptTerms' ? 'terms' : field);
      setStep(field === 'acceptTerms' && !guest ? 'summary' : 'details');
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

  /** A guest's details are right: the code goes to the e-mail, and the next step waits for it. */
  async function sendGuestCode(again = false) {
    if (!guest || !hold || submitting.current) return;
    setError('');
    setInvalidContact(null);
    const checked = checkContact({ ...form, acceptTerms: true }, dialForTimeZone(salon.timezone));
    if (!checked.ok) {
      setInvalidContact(checked.problem);
      setStep('details');
      return;
    }
    const about = JSON.stringify([hold.holdId, checked.contact]);
    // Back from the code and on again with the same details: that code still works.
    if (!again && sentCode?.about === about) {
      // Typed anew: a full code left in the field would have nothing to send it with.
      setGuestCode('');
      setCodeError('');
      setStep('code');
      return;
    }
    setSubmitting(true);
    try {
      await withNetworkTimeout(api.sendBookingCode(hold, checked.contact, locale));
      if (!mounted.current) return;
      setGuestCode('');
      setCodeError('');
      setPayNotice(null);
      setSentCode({ about, email: checked.contact.email, at: Date.now() });
      setStep('code');
    } catch (e) {
      if (!mounted.current) return;
      if (afterBookingError(e, 'held') === 'pickTimeAgain') loseTime(e, bookingErrorText(e, t));
      else contactError(e, () => void sendGuestCode(again));
    } finally {
      setSubmitting(false);
    }
  }

  function typeCode(code: string) {
    setGuestCode(code);
    setCodeError('');
    setFailure(null);
    if (code.length === 6) void confirmBooking(false, code);
  }

  /**
   * Task 180e: signed in - no code; the visit is booked with the session's email. A guest books
   * with the code from the e-mail, which also signs them in.
   */
  async function confirmBooking(payNoticeAccepted = false, code = '') {
    if (!hold || submitting.current || promo.checking) return;
    if (guest ? !code : !person || !ready) return;
    // Show the checked price or rejection before the client confirms it.
    if (promo.code.trim() && !promo.problem) {
      promo.apply();
      setOpenRow('code');
      scroll.current?.scrollTo({ y: promoTop.current, animated: false });
      return;
    }
    setInvalidWish(undefined);
    setError('');
    setInvalidContact(null);
    const checked = checkContact(
      { ...form, acceptTerms: guest || !needsTerms || form.acceptTerms },
      dialForTimeZone(salon.timezone),
    );
    if (!checked.ok) {
      setInvalidContact(checked.problem);
      if (checked.problem !== 'terms') setCorrecting(true);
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
      if (sentProducts.current?.holdId !== hold.holdId)
        sentProducts.current = { holdId: hold.holdId, items: productsToSend(productIds ?? []) };
      let settled = false;
      const wished = asksWishes(questions) ? wishesToSend(wishes, questions) : undefined;
      const items = sentProducts.current.items;
      const request = (
        guest
          ? api.confirmBooking(hold, code, wished, payNoticeAccepted, items, example?.id)
          : api.confirmBookingSignedIn(
              hold,
              contact,
              locale,
              wished,
              payNoticeAccepted,
              bonus?.id === hold.holdId ? fitBonus(bonus.amount) : undefined,
              quote ? { code: quote.code, expectedTotalGrosze: quote.totalGrosze } : undefined,
              items,
              example?.id,
            )
      ).finally(() => {
        settled = true;
      });
      // The screen was left before a late answer came: the client is signed in all the same.
      if (guest)
        void request.then(
          (late) => {
            if (attempt !== confirmationAttempt.current && late?.session)
              props.onSignedIn(late.session.person);
          },
          () => undefined,
        );
      let confirmed: BookingConfirmed;
      try {
        confirmed = await withNetworkTimeout(request);
      } catch (error) {
        if (settled) throw error;
        if (attempt !== confirmationAttempt.current) return;
        // A timeout unlocks Retry, but the original POST may still confirm the visit.
        setSubmitting(false);
        setAwaitingReply(true);
        fail(error, () => void confirmBooking(payNoticeAccepted, code), true);
        confirmed = await request;
      }
      if (attempt !== confirmationAttempt.current) return;
      if (!confirmed?.appointment) throw new TypeError('Incomplete confirmation response');
      const owner = person ?? confirmed.session?.person;
      if (owner) await bookingRulesStore.remember(owner.id, salon.slug);
      if (attempt !== confirmationAttempt.current) return;
      setError('');
      forgetNearestTimes(api);
      endBookingAttempt();
      setDone(confirmed);
      setStep('done');
      if (guest && confirmed.session) props.onSignedIn(confirmed.session.person);
    } catch (e) {
      if (attempt !== confirmationAttempt.current) return;
      if (e instanceof ApiError && e.status < 500 && e.code !== 'REQUEST_IN_PROGRESS')
        sentProducts.current = null;
      if (e instanceof ApiError && e.status === 401) {
        onSessionEnded();
        return;
      }
      if (quote && isPromoError(e)) {
        promo.refused(e, quote.code);
        setOpenRow('code');
        scroll.current?.scrollTo({ y: promoTop.current, animated: false });
        return;
      }
      if (!validationField(e, ['acceptTerms']) && showPayNotice(e, hold.holdId)) return;
      if (afterBookingError(e, 'held') === 'pickTimeAgain') loseTime(e, bookingErrorText(e, t));
      else if (guest && (isCodeError(e) || validationField(e, ['code']))) {
        setCodeError(validationField(e, ['code']) ? t.signIn.badCode : bookingErrorText(e, t));
        // This code is of no use any more: a new one can be asked for at once.
        if (e instanceof ApiError && (e.code === 'CODE_EXPIRED' || e.code === 'CODE_NOT_SENT'))
          setSentCode((sent) => sent && { ...sent, about: '', at: 0 });
      } else if (!showWishError(e))
        contactError(e, () => void confirmBooking(payNoticeAccepted, code), true);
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
  const titles = {
    lost: lostWords[locale].title,
    staff: b.chooseMaster,
    time: b.pickTime,
    details: guest ? guestText.lastStep : b.yourVisit,
    code: guestText.enterCode,
    wishes: hasQuestions ? t.wishStep.moodQ : t.wishStep.photosQ,
    summary: b.summary,
  };
  const currentStep = step in titles ? (step as keyof typeof titles) : undefined;
  const bookingStep = currentStep === 'code' || currentStep === 'lost' ? undefined : currentStep;
  // Whether the details are a step is known only with the profile; correcting them is not one.
  const steps = bookingSteps({
    staff: asksStaff,
    time: !quick,
    details: asksDetails || !ready,
    wishes: false,
    summary: !guest,
  });
  // Another time and the wishes of a repeat booking are side trips, not steps of it.
  const counted = !!bookingStep && steps.includes(bookingStep);
  const progress =
    counted &&
    (guest ? step !== 'details' : ready || profileError) &&
    !(correcting && step === 'details')
      ? fill(b.progress, {
          n: String(steps.indexOf(bookingStep) + 1),
          total: String(steps.length),
        })
      : undefined;
  const complete = !!result && dates.every((date) => result.days.has(date));
  /** The first weeks are known: from here on only days with free times are added. */
  const settled = !!result && dates.slice(0, firstDays).every((date) => result.days.has(date));
  const freeDates = useMemo(
    () => dates.filter((date) => result?.days.get(date)?.slots.length),
    [dates, result],
  );
  const selectedHold = hold?.selection === selection ? hold : null;
  // A day picked during loading stays selected even when the completed range has no times on it.
  const visibleDates = settled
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

  const moreDays = reach < allDays;
  function showMoreDays() {
    if (complete && moreDays) setReach(Math.min(allDays, reach + DAYS_AT_ONCE));
  }
  function daysScrolled({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    if (contentOffset.x + layoutMeasurement.width * 2 >= contentSize.width) showMoreDays();
  }
  // Nothing free yet, or a day chosen further ahead: look on without waiting for the client.
  const lookFurther =
    step === 'time' &&
    moreDays &&
    complete &&
    (!freeDates.length || (!!selectedDay && selectedDay > dates[dates.length - 1]!));
  useEffect(() => {
    if (lookFurther) setReach((days) => Math.min(allDays, days + DAYS_AT_ONCE));
  }, [lookFurther, allDays, reach]);

  useEffect(() => reportStep(api, salon.slug, 'started'), [api, salon.slug]);
  const funnelStep =
    step === 'time' && result
      ? daySlots?.length
        ? 'times_shown'
        : complete && !moreDays && !freeDates.length && !hold
          ? 'no_times'
          : undefined
      : hold && (guest ? step === 'details' : step === 'summary')
        ? 'details_opened'
        : undefined;
  useEffect(() => {
    if (funnelStep) reportStep(api, salon.slug, funnelStep);
  }, [api, salon.slug, funnelStep]);

  const heldStart = heldOnDay?.start;
  const availableSlots = useMemo(
    () => (heldStart ? daySlots?.filter((slot) => slot.start !== heldStart) : daySlots),
    [daySlots, heldStart],
  );

  // The code replaces happy hours: with it the card has the full price of the service.
  const withCode = step === 'summary' ? quote : null;
  const heldListPrice =
    hold && !withCode && hold.listPriceGrosze != null
      ? formatPrice(hold.listPriceGrosze, hold.currency, locale)
      : undefined;
  const heldPercent = withCode ? null : hold?.happyHourPercent;

  const contactTop = useRef(0);
  const promoTop = useRef(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [step]);
  const previewHold = step === 'time' ? heldOnDay : step === 'staff' ? null : selectedHold;
  const footerStaff =
    step === 'staff'
      ? (shownStaff.find((s) => s.id === staffId) ??
        (activeSpeaks.length ? shownStaff[0] : undefined))
      : staffList.find((s) => s.id === staffId);
  const staffLabel = footerStaff?.displayName ?? b.anyMaster;
  const plainPrice = previewHold
    ? formatPrice(withCode?.totalGrosze ?? previewHold.priceGrosze, previewHold.currency, locale)
    : footerStaff
      ? formatPrice(staffPrice(footerStaff.id), salon.currency, locale)
      : service
        ? pricesDiffer
          ? servicePriceText(service, salon.currency, locale, b.priceFrom)
          : formatPrice(service.priceFromGrosze, salon.currency, locale)
        : '';
  const price = withTax(plainPrice, salon.plusTax?.services, locale);
  const summaryLine = [
    service && durationText(staffDuration(previewHold?.staffId ?? footerStaff?.id), t.units),
    previewHold && formatDay(previewHold.date, locale, salon.timezone),
    previewHold && clock(previewHold.time),
    previewHold?.staffName ?? (hasStaff && step !== 'time' ? staffLabel : null),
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
  /** Wishes, bonuses and the code must not follow the client into another account. */
  function forgetPersonal() {
    formOwner.current = undefined;
    setWishes(NO_WISHES);
    setBonus(undefined);
    promo.forget();
  }
  function releaseTime() {
    if (hold) void api.releaseHold(hold);
    setPhotosOpen(false);
    setPhotoCount(0);
    backToTimes('');
  }
  // After a session that ended on its own another client keeps the time and the products, but
  // nothing personal. Example photos belong to the held time, so with them it is given back.
  const owner = useRef(person?.id);
  const changeOwner = useEffectEvent((id: string) => {
    if (owner.current && owner.current !== id && !done) {
      forgetPersonal();
      if (photosOpen) releaseTime();
    }
    owner.current = id;
  });
  useEffect(() => {
    if (person?.id) changeOwner(person.id);
  }, [person?.id]);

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
    forgetPersonal();
    releaseTime();
    onSessionEnded();
  }

  const lostStaff = lost?.staffId ? salon.staff.find((s) => s.id === lost.staffId) : undefined;
  const lostDate = lost?.found.lost.date;
  // The waiting list offers only the day of the lost time.
  const lostDay = useMemo(
    () => new Map(lostDate ? [[lostDate, { durationMinutes: 0, slots: [] }]] : []),
    [lostDate],
  );
  function takeOther(time: OtherTime) {
    void pickTime(
      { ...time, staffIds: time.staffId ? [time.staffId] : [], discountPercent: null },
      time.staffId,
    );
  }

  function editContact() {
    setCorrecting(true);
    setStep('details');
  }
  function changeTime() {
    setError('');
    setPayNotice(null);
    setCorrecting(false);
    setStep('time');
  }
  const wishesText = asksWishes(questions)
    ? wishesSummary({ wishes, wishQuestions: questions }, t)
    : '';
  const sameWishes = !!wishesText && !wishesChanged(wishes, lastWishes);
  const cancelUntil = hold
    ? formatInstant(hold.changeableUntil, locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: salon.timezone,
      })
    : '';
  const rowText = summaryWords[locale];
  const rowWords = visitCardWords[locale];
  const showProducts = offerProducts && (!!suggestions || !!productError);
  const spent = hold && bonus?.id === hold.holdId ? fitBonus(bonus.amount) : 0;
  const money = (grosze: number) => formatPrice(grosze, hold?.currency ?? salon.currency, locale);
  const toggleRow = (row: 'products' | 'code') => () =>
    setOpenRow((open) => (open === row ? null : row));
  const rows: SummaryRow[] = [];
  // A repeat booking keeps its own row, which says "same as last time".
  if ((hasQuestions && !quick) || service?.wishPhotos)
    rows.push({
      key: 'wishes',
      label: !service?.wishPhotos
        ? rowWords.wishes
        : hasQuestions && !quick
          ? rowText.wishes
          : t.wishStep.photosQ,
      value:
        [!quick && wishesText, photoCount > 0 && `${photoCount}/${MAX_WISH_PHOTOS}`]
          .filter(Boolean)
          .join(' · ') || rowWords.add,
      onPress: () => {
        if (service?.wishPhotos && (!hasQuestions || quick)) setPhotosOpen(true);
        setStep('wishes');
      },
    });
  if (showProducts)
    rows.push({
      key: 'products',
      label: rowText.products,
      value: selectedIds.length ? productCount(locale, selectedIds.length) : rowWords.add,
      expanded: openRow === 'products',
      onPress: toggleRow('products'),
    });
  if (!guest) {
    rows.push({
      key: 'code',
      label: salon.loyaltyEnabled ? rowText.code : promoWords[locale].title,
      value:
        [
          promo.applied &&
            [promo.applied, quote && promoDiscount(quote, quote.priceGrosze, locale)]
              .filter(Boolean)
              .join(' '),
          spent ? `−${money(spent)}` : '',
        ]
          .filter(Boolean)
          .join(' · ') ||
        (freeBonus > 0
          ? `${walletWords[locale].bonuses} ${money(fitBonus(freeBonus))}`
          : rowWords.add),
      expanded: openRow === 'code',
      onPress: toggleRow('code'),
    });
    rows.push({
      key: 'contact',
      label: form.name,
      value: formatPhone(form.phone) || form.phone,
      a11yLabel: [b.editContact, form.name, form.phone, form.email].filter(Boolean).join(', '),
      onPress: editContact,
    });
  }
  /** The price before happy hours, crossed out next to the button. */
  const showsDeal = step === 'details' || (step === 'summary' && !quick);
  const productsCard = showProducts ? (
    <BookingProductsCard
      taxed={salon.plusTax?.products}
      items={suggestions}
      failure={productError}
      retry={() => setProductAttempt((n) => n + 1)}
      t={t}
      locale={locale}
      selected={selectedIds}
      disabled={busy || !!failure?.confirmationPending}
      change={(product, direction) =>
        setChoice((current) => changeSelection(current, product, direction))
      }
    />
  ) : null;
  // The summary of a repeat booking has one sum: what is left after the code and the bonuses.
  const quickDue =
    (withCode?.totalGrosze ?? hold?.priceGrosze ?? 0) -
    (hold && bonus?.id === hold.holdId ? fitBonus(bonus.amount) : 0);
  const quickFull = withCode?.priceGrosze ?? hold?.listPriceGrosze ?? hold?.priceGrosze ?? 0;
  const quickPrice = formatPrice(quickDue, hold?.currency ?? salon.currency, locale);
  const quickOldPrice =
    quickFull > quickDue
      ? formatPrice(quickFull, hold?.currency ?? salon.currency, locale)
      : undefined;
  function continueBooking() {
    if (step === 'staff') {
      pickMaster(footerStaff?.id);
    } else if (step === 'time') {
      if (heldOnDay && Date.parse(heldOnDay.expiresAt) <= Date.now())
        loseTime(new ApiError(410, 'Hold expired', 'HOLD_EXPIRED'), b.HOLD_EXPIRED);
      else if (heldOnDay) setStep(quick && !asksDetails ? 'summary' : 'details');
    } else if (step === 'details' && guest) void sendGuestCode();
    else if (step === 'code') void confirmBooking(!!currentNotice, guestCode);
    else if (step === 'details') {
      const checked = checkContact({ ...form, acceptTerms: true }, dialForTimeZone(salon.timezone));
      if (!checked.ok) {
        setInvalidContact(checked.problem);
        return;
      }
      setFailure(null);
      setCorrecting(false);
      setStep('summary');
    } else if (step === 'wishes') setStep(afterWishes);
    else if (step === 'summary') void confirmBooking(!!currentNotice);
  }
  useAnnounceSelection(
    step === 'time' && day
      ? [formatDay(day, locale, salon.timezone), heldOnDay && clock(heldOnDay.time)]
          .filter(Boolean)
          .join(' · ')
      : (step === 'details' || step === 'code' || step === 'wishes' || step === 'summary') &&
          selectedHold
        ? formatDay(selectedHold.date, locale, salon.timezone) + ' · ' + clock(selectedHold.time)
        : '',
  );
  const heldVisit = hold ? (
    <HeldVisit
      when={`${clock(hold.time)} · ${formatDay(hold.date, locale, salon.timezone)}`}
      details={[
        hold.serviceName,
        hold.staffName,
        durationText(staffDuration(hold.staffId), t.units),
        heldPercent ? `−${heldPercent}%` : '',
      ]
        .filter(Boolean)
        .join(' · ')}
      place={[salon.name, salonAddress(salon)].filter(Boolean).join(' · ')}
      move={t.visit.move}
      heldFor={b.heldFor}
      expiresAt={hold.expiresAt}
      busy={busy}
      onMove={changeTime}
    />
  ) : null;
  /** With the other wishes, or alone when the salon asks for nothing else. */
  const wishPhotos =
    !service?.wishPhotos || !hold ? null : photosOpen ? (
      <WishPhotosPicker key={hold.holdId} t={t} api={api} hold={hold} onCount={setPhotoCount} />
    ) : (
      <Button kind="link" label={t.wishStep.photosQ} onPress={() => setPhotosOpen(true)} />
    );
  // A session that ends after the booking does not take the booked visit off the screen.
  if (!person && !guest && !done)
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
            title={currentStep ? titles[currentStep] : b.pickService}
            progress={progress}
            back={b.back}
            close={t.salon.closePhoto}
            busy={busy}
            onBack={goBack}
            onClose={props.onBack}
          />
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
            !failure?.retry && (step === 'staff' || step === 'time') && result?.error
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
            {serviceGroups(salon, qrStaff?.serviceIds).map((g) => (
              <View key={g.id ?? 'other'} style={{ gap: 8 }}>
                {salon.categories.length > 0 ? (
                  <Text style={styles.group}>{g.name ?? t.salon.uncategorized}</Text>
                ) : null}
                {g.services.map((s) => (
                  <ServiceCard
                    key={s.id}
                    service={s}
                    currency={salon.currency}
                    locale={locale}
                    t={t}
                    selected={s.id === serviceId}
                    onPress={() => pickService(s.id)}
                  />
                ))}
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

        {step === 'lost' && lost && service ? (
          <LostTime
            key={lost.found.lost.start}
            t={t}
            locale={locale}
            found={lost.found}
            service={service.name}
            staff={lostStaff && { id: lostStaff.id, name: lostStaff.displayName }}
            busy={busy}
            onPick={takeOther}
            onAll={() => {
              setDay(lost.found.lost.date);
              setStep('time');
            }}
          >
            <WaitlistPanel
              api={api}
              t={t}
              locale={locale}
              salon={salon}
              serviceId={service.id}
              staffId={lost.staffId}
              days={lostDay}
              duration={staffDuration(lost.staffId)}
              signedIn={!!person}
              window={lostWindow(lost.found.lost.time, staffDuration(lost.staffId))}
            />
          </LostTime>
        ) : null}

        {step === 'time' ? (
          <View style={{ gap: 12 }}>
            <Button
              kind="secondary"
              label={staffLabel + ' ▾'}
              a11yLabel={staffLabel}
              expanded={changeStaff}
              disabled={busy}
              onPress={() => setChangeStaff(!changeStaff)}
            />
            {changeStaff ? (
              <View role="group" style={styles.chips} accessibilityLabel={b.pickStaff}>
                <Chip
                  label={b.anyShort}
                  pressed={!staffId}
                  disabled={busy}
                  onPress={() => filterStaff()}
                />
                {staffList.map((who) => (
                  <Chip
                    key={who.id}
                    label={who.displayName}
                    pressed={staffId === who.id}
                    disabled={busy}
                    onPress={() => filterStaff(who.id)}
                  />
                ))}
              </View>
            ) : null}
            {visibleDates.length === 0 ? (
              complete || !result?.error ? (
                <Text aria-live="polite" style={styles.muted}>
                  {complete && !moreDays ? b.noSlotsAtAll : t.visit.loadingSlots}
                </Text>
              ) : null
            ) : (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.days}
                  onScroll={daysScrolled}
                  scrollEventThrottle={100}
                >
                  {visibleDates.map((date) => (
                    <BookingDay
                      key={date}
                      date={date}
                      locale={locale}
                      timeZone={salon.timezone}
                      on={date === day}
                      busy={busy}
                      onSelect={selectDay}
                    />
                  ))}
                  {settled && !complete && !result?.error ? (
                    <ActivityIndicator
                      accessibilityLabel={t.visit.loadingSlots}
                      color={colors.ink}
                    />
                  ) : complete && moreDays ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t.catalog.more}
                      disabled={busy}
                      onPress={showMoreDays}
                      style={[styles.dayChip, { justifyContent: 'center' }]}
                    >
                      <Text style={styles.chevron}>›</Text>
                    </Pressable>
                  ) : null}
                </ScrollView>
                {day ? (
                  <Text testID="booking-selection" aria-live="polite" style={styles.strong}>
                    {formatDay(day, locale, salon.timezone)}
                  </Text>
                ) : null}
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
                        label={
                          b.earliest + ' · ' + formatDay(freeDates[0]!, locale, salon.timezone)
                        }
                        onPress={() => setDay(freeDates[0]!)}
                      />
                    )}
                  </View>
                ) : null}
                {holdingSlot ? (
                  <Text role="status" aria-live="polite" style={styles.text}>
                    {fill(b.holdingTime, { time: clock(holdingSlot.time) })}
                  </Text>
                ) : null}
                {heldOnDay ? (
                  <Chip
                    label={clock(heldOnDay.time)}
                    pressed
                    disabled={busy}
                    onPress={() => {
                      setError('');
                      if (Date.parse(heldOnDay.expiresAt) <= Date.now())
                        loseTime(new ApiError(410, 'Hold expired', 'HOLD_EXPIRED'), b.HOLD_EXPIRED);
                      else setStep(quick && !asksDetails ? 'summary' : 'details');
                    }}
                  />
                ) : null}
                <SlotList
                  slots={availableSlots}
                  slotPrices={slotPrices}
                  locale={locale}
                  currency={salon.currency}
                  timeZone={salon.timezone}
                  t={t}
                  busy={busy}
                  holdingSlot={holdingSlot}
                  pickTime={pickTime}
                />
              </>
            )}
            {settled && service ? (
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

        {quick && step === 'summary' && !hold && chosenTime ? (
          <Text role="status" aria-live="polite" style={styles.text}>
            {fill(b.holdingTime, { time: clock((holdingSlot ?? chosenTime).time) })}
          </Text>
        ) : null}
        {guest && step === 'details' && hold ? heldVisit : null}
        {guest && step === 'code' && hold && sentCode ? (
          <GuestCode
            t={t}
            locale={locale}
            email={sentCode.email}
            code={guestCode}
            error={codeError || undefined}
            busy={busy || awaitingReply}
            resendAt={sentCode.at ? sentCode.at + RESEND_MS : 0}
            onCode={typeCode}
            onResend={() => void sendGuestCode(true)}
          >
            {heldVisit}
          </GuestCode>
        ) : null}
        {quick && step === 'summary' && hold ? (
          <>
            <QuickVisit
              when={`${clock(hold.time)} · ${formatDay(hold.date, locale, salon.timezone)}`}
              details={[
                hold.serviceName,
                hold.staffName,
                `${staffDuration(hold.staffId)} ${t.visits.minutes}`,
              ].join(' · ')}
              salon={salon.name}
              address={salonAddress(salon)}
              move={t.visit.move}
              busy={busy}
              onMove={changeTime}
            >
              <HoldCountdown key={hold.holdId} expiresAt={hold.expiresAt} label={b.heldFor} />
            </QuickVisit>
            {hasQuestions ? (
              <WishesRow
                locale={locale}
                summary={sameWishes ? rebookWords[locale].lastTime : wishesText}
                details={sameWishes ? wishesText : undefined}
                onPress={() => {
                  if (!busy) setStep('wishes');
                }}
              />
            ) : null}
            <QuickPayment
              label={visitCardWords[locale].toPay}
              price={quickPrice}
              oldPrice={quickOldPrice}
              discount={heldPercent ? `−${heldPercent}%` : undefined}
              a11yLabel={[
                quickOldPrice && `${t.visit.price} ${quickOldPrice}`,
                heldPercent && `${t.visit.discount} −${heldPercent}%`,
                `${visitCardWords[locale].toPay} ${quickPrice}`,
              ]
                .filter(Boolean)
                .join(', ')}
            />
          </>
        ) : !guest && (step === 'details' || step === 'summary') && hold ? (
          <>
            {heldVisit}
            {step === 'summary' ? (
              <Text style={styles.text}>
                {Date.parse(hold.changeableUntil) > Date.now()
                  ? `${fill(summaryWords[locale].cancelUntil, { time: cancelUntil })} `
                  : ''}
                {b.salonPayment.charAt(0).toLocaleUpperCase(locale) + b.salonPayment.slice(1)}.
              </Text>
            ) : null}
          </>
        ) : null}

        {step === 'summary' && ready && hold && !currentNotice ? (
          <SummaryRows rows={rows} disabled={busy} />
        ) : null}
        {((step === 'summary' && ready) || (guest && step === 'details')) &&
          offerProducts &&
          removed.length > 0 && (
            <ErrorText>
              {fill(bookingProductsWords[locale].removed, { names: removed.join(', ') })}
            </ErrorText>
          )}
        {step === 'summary' && ready && openRow === 'products' ? productsCard : null}

        {step === 'summary' && ready && hold && example ? (
          <ExampleCard
            work={example}
            locale={locale}
            remove={t.catalog.clearLanguages}
            busy={busy || !!failure?.confirmationPending}
            onRemove={() => setExampleLeftOut(true)}
          />
        ) : null}
        {step === 'summary' && ready && hold ? (
          // Closed, it still asks what the client can spend: the row says it.
          <View
            style={{ gap: 14, display: openRow === 'code' ? 'flex' : 'none' }}
            onLayout={(event) => (promoTop.current = event.nativeEvent.layout.y)}
          >
            <PromoCard
              promo={promo}
              t={t}
              locale={locale}
              // A booking without an answer is repeated exactly as it was sent.
              disabled={busy || !!failure?.confirmationPending}
            />
            {salon.loyaltyEnabled ? (
              <VisitBonus
                key={hold.holdId}
                api={api}
                locale={locale}
                t={t}
                hold={hold}
                currency={hold.currency}
                selected={bonus?.id === hold.holdId ? bonus.amount : 0}
                disabled={busy || promo.checking}
                fit={fitBonus}
                onAmount={setFreeBonus}
                onSessionEnded={onSessionEnded}
                onSelect={(amount) => setBonus({ id: hold.holdId, amount })}
              />
            ) : null}
          </View>
        ) : null}
        {(ready ? step === 'summary' : guest && step === 'code') && currentNotice ? (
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

        {!guest &&
        (step === 'details' || step === 'summary' || (step === 'wishes' && profileError)) &&
        !ready ? (
          profileError ? (
            <View>
              <ErrorText>{errorText(profileError, t)}</ErrorText>
              <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
            </View>
          ) : (
            <Text style={{ color: colors.plain }}>{t.loading}</Text>
          )
        ) : null}
        {(step === 'details' || step === 'summary') &&
        (ready || guest) &&
        hold &&
        !currentNotice ? (
          <View
            style={{ gap: 12 }}
            onLayout={(event) => {
              contactTop.current = event.nativeEvent.layout.y;
            }}
          >
            {step === 'summary' ? null : (
              <>
                {guest ? null : (
                  <Text style={styles.text}>
                    {fill(b.bookingFor, {
                      contact: [form.name, form.email].filter(Boolean).join(' · '),
                    })}
                  </Text>
                )}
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
                {guest ? (
                  <Field
                    label={b.email}
                    hint={guestText.codeByEmail}
                    onInvalidLayout={
                      invalidContact === 'email'
                        ? (y) =>
                            scroll.current?.scrollTo({ y: contactTop.current + y, animated: false })
                        : undefined
                    }
                  >
                    <FieldInput
                      accessibilityLabel={b.email}
                      error={invalidContact === 'email' ? PROBLEM_TEXT.email(t) : undefined}
                      editable={!busy}
                      value={form.email}
                      onChangeText={(value) => updateContact('email', value)}
                      onSubmitEditing={() => void sendGuestCode()}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="emailAddress"
                      inputMode="email"
                      style={styles.input}
                    />
                  </Field>
                ) : null}
                {!guest && invalidContact === 'email' && (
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
            )}
            {guest ? (
              <>
                <SummaryRows rows={rows} disabled={busy} />
                {openRow === 'products' ? productsCard : null}
              </>
            ) : null}
            {(step === 'summary' || guest) && (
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
            {step === 'details' ? (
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
          </View>
        ) : null}

        {step === 'wishes' && !hasQuestions ? wishPhotos : null}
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
                // Moving on by itself would cut off a photo being added.
                if (!quick && !photosOpen && answeredWishChoices(value, questions))
                  setStep(afterWishes);
              }}
            />
            {wishPhotos}
            <Button
              kind="link"
              label={t.wishStep.skip}
              onPress={() => {
                setWishes(NO_WISHES);
                setInvalidWish(undefined);
                setFailure(null);
                setStep(afterWishes);
              }}
            />
          </View>
        )}
        {step === 'done' && done ? (
          <BookingDone
            api={api}
            t={t}
            locale={locale}
            salon={salon}
            booked={done}
            signedIn={!!person || !!done.session}
            products={{
              chosen: productIds ?? [],
              result: products,
              nameOf: (id) =>
                [...(items?.previous ?? []), ...(items?.other ?? [])].find((p) => p.id === id)
                  ?.name,
            }}
            onChanged={props.onChanged}
            onSessionEnded={onSessionEnded}
            onClose={() => {
              props.onChanged();
              props.onBack();
            }}
            onVisits={props.onFinished}
          />
        ) : null}
      </ScrollView>
      {hold && currentStep && !failure?.confirmationPending ? (
        <HoldExtend
          key={hold.holdId}
          api={api}
          hold={hold}
          t={t}
          disabled={busy}
          onExtending={setExtending}
          onExtended={(expiresAt) =>
            setHold((now) => (now?.holdId === hold.holdId ? { ...now, expiresAt } : now))
          }
          onLost={(error) => loseTime(error, bookingErrorText(error, t))}
        />
      ) : null}
      {currentStep && step !== 'lost' && (step !== 'code' || currentNotice) && (
        <StepFooter
          service={
            step === 'details' || step === 'code' || step === 'summary' ? undefined : service?.name
          }
          paymentHint={
            step === 'details' || (step === 'summary' && !quick) ? b.salonPayment : undefined
          }
          price={price}
          // "150 120 zł": the currency once, as there is little room next to the button.
          oldPrice={
            withCode
              ? formatPrice(withCode.priceGrosze, withCode.currency, locale).replace(/\s*zł$/, '')
              : showsDeal
                ? heldListPrice?.replace(/\s*zł$/, '')
                : undefined
          }
          priceLabel={
            withCode
              ? `${t.visit.price} ${formatPrice(withCode.priceGrosze, withCode.currency, locale)}, ${t.visit.toPay} ${price}`
              : showsDeal && heldListPrice
                ? [
                    `${t.visit.price} ${heldListPrice}`,
                    heldPercent && `${t.visit.discount} −${heldPercent}%`,
                    `${t.visit.toPay} ${price}`,
                  ]
                    .filter(Boolean)
                    .join(', ')
                : undefined
          }
          details={summaryLine}
          label={
            currentNotice
              ? b.acceptPayNotice
              : step === 'summary'
                ? b.reserve
                : guest && step === 'details'
                  ? b.sendCode
                  : b.next
          }
          busy={busy || (awaitingReply && !!failure?.confirmationPending)}
          disabled={
            step === 'staff'
              ? !shownStaff.length
              : step !== 'time' &&
                ((!ready && !guest) || !hold || (step === 'summary' && promo.checking))
          }
          // Only the client picks the time: the button is there once one is held.
          onNext={step === 'time' && !heldOnDay ? undefined : continueBooking}
        />
      )}
    </View>
  );
}

function Choice(props: {
  codes?: ReturnType<typeof staffLanguageCodes>;
  title: string;
  selected: boolean;
  photoUrl?: string | null;
  meta?: string;
  /** The specialist's nearest free time (task 12). */
  free?: string;
  right?: string;
  onPress: () => void;
}) {
  const styles = useBranded(sheet);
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
        <Text style={styles.strong}>{props.title}</Text>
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
  const styles = useBranded(sheet);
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
  const styles = useBranded(sheet);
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

const sheet = themedStyles(() => ({
  screen: { padding: 20, gap: 14 },
  section: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  qrStaff: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  qrStaffText: { maxWidth: '100%', color: colors.ink, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  group: { color: colors.ink, fontSize: 13, fontWeight: '700', letterSpacing: 1, marginTop: 4 },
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
  dayChipOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  dayWeek: { fontSize: 12, color: colors.muted, textTransform: 'capitalize' },
  dayNumber: { fontSize: 18, fontWeight: '700', color: colors.ink },
  onText: { color: colors.onAccent },
  input: {
    // Leave room for fractional scroll offsets when the keyboard shrinks the viewport.
    ...(Platform.OS === 'web' && { scrollMarginBlock: 8 }),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    color: colors.ink,
  },
  legalLink: { textDecorationLine: 'underline' },
  check: { minHeight: 44, flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  boxMark: { color: colors.onAccent, fontSize: 14, fontWeight: '700' },
}));
