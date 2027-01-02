import { clockField, clockText, phoneExample } from '../american';
import { listGap } from '../listGap';
import { useSettleHold } from '../settleHold';
import { useReducedMotion } from '../useReducedMotion';
import { saveVisitLabel } from './visitPrimaryAction';
import { useWalkInPrice, walkInLines, WalkInPrice } from './WalkInPrice';
import { VisitActionLayout } from './VisitActionLayout';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import { FieldError, FormField } from '../formFields';
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { BackHandler, FlatList, Text, Keyboard, View, type ScrollViewInstance } from 'react-native';
import type {
  AppointmentDetail,
  Availability,
  BusinessApi,
  Calendar,
  CustomerList,
  Locale,
  ServiceList,
  StaffList,
} from '../api';
import { ApiError } from '../api';
import { localToIso } from '../blocks';
import { matching } from '../country';
import { addDays, dayLabel, dayTitle, timeIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import {
  activeServices,
  checkNewClient,
  clientFieldProblem,
  createProblem,
  findSubmittedVisit,
  freeTimes,
  maySearchClients,
  newAppointmentBody,
  newClientErrorField,
  newClientFrom,
  readTime,
  priceLocale,
  shortPrice,
  slotShortage,
  staffForService,
  timesNear,
  walkInDays,
  type ClientProblem,
  type MyRights,
} from '../newVisit';
import { visitNotificationWords } from '../locales/visitNotificationWords';
import { outsideHours } from '../outsideHours';
import { dialForTimeZone, usPhone } from '../phone';
import { screenRead, type BusinessNetwork } from '../network';
import { BusinessNetworkContext, Button, colors, ErrorText, Heading, Pressable } from '../ui';
import {
  canBookEntry,
  displayedEntry,
  waitlistChanged,
  waitlistOfDay,
  rememberWaitlistBooking,
  presetChoice,
  type NewVisitPreset,
} from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import type { PaymentMethod } from '../payment';
import { handyFirst, handyWords } from '../handyTimes';
import { themedStyles } from '../theme';

// Bound the whole operation, including transports that ignore cancellation.
async function visitRequest<T>(request: Promise<T>, signal?: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        cancel = () => reject(new Error('Visit selection changed'));
        if (signal?.aborted) return cancel();
        signal?.addEventListener('abort', cancel);
        timer = setTimeout(() => reject(new Error('Visit request timed out')), 15_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal?.removeEventListener('abort', cancel);
  }
}

// Register the deadline with the banner even for API methods without a signal.
function visitRead<T>(
  network: BusinessNetwork | null,
  read: () => Promise<T>,
  signal?: AbortSignal,
) {
  const attempt = () => visitRequest(read(), signal);
  return network ? network.send(attempt, true, signal) : attempt();
}

async function returnToLogin(api: BusinessApi) {
  // The API already tried token renewal. Restart at the app's account chooser
  // with no credentials, keeping drafts scoped to their original account.
  if (api.signedIn) await visitRequest(api.signOut()).catch(() => undefined);
  const { reloadAppAsync } = await import('expo');
  await reloadAppAsync('Business session expired');
}

type Client = { id: string; name: string; phone: string | null } | null;

/** Services are searched once the list is longer than this (always, for a time from the calendar). */
const SEARCH_FROM = 8;

/**
 * "New visit" (task 17a): service → specialist → day and free time → client → save. Every choice
 * folds into one line. A time outside working hours and "the client has already been" (today or
 * yesterday) are under "another time"; the email and the note open under one link.
 * A specialist books only for themselves; the server checks every right and time again.
 */
export function NewVisitScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  today: string;
  /** The day the calendar shows: new visits start there (not before today). */
  date: string;
  me: MyRights;
  mineId: string | null;
  /** The specialist the calendar shows, chosen by itself when they do the service. */
  staffId?: string | null;
  /**
   * Task 94: a client from the waiting list — service, specialist, day and contacts filled in.
   * Task 223: "Umów ponownie" — the same, with the client from the base and the visit's time.
   */
  preset?: NewVisitPreset;
  onBack: () => void;
  onCreated: (visit: Pick<AppointmentDetail, 'id' | 'date'>) => void;
}) {
  const { api, t, salon, me, mineId, onBack, preset } = props;
  useSettleHold();
  const n = t.newVisit;
  const notifications = visitNotificationWords[props.locale];
  const network = useContext(BusinessNetworkContext);
  const redirecting = useRef(false);
  const failure = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401 && !redirecting.current) {
        redirecting.current = true;
        void returnToLogin(api).catch(() => {
          redirecting.current = false;
        });
      }
      return errorText(error, t) || t.error.network;
    },
    [api, t],
  );
  // Rebooking has a customer ID. Waitlist presets only carry the entry's contact fields.
  const source = preset
    ? JSON.stringify([
        preset.slot ? 'slot' : preset.customer ? 'rebook' : 'waitlist',
        preset.waitlistId,
        preset.serviceId,
        preset.staffId,
        preset.date,
        preset.time,
        preset.customer?.id ?? [preset.client.name, preset.client.phone, preset.client.email],
      ])
    : 'manual';
  const draftKey = `newVisit.${source}.`;
  const clearDraft = useClearFormDraft(draftKey);
  const [services, setServices] = useState<ServiceList | null>(null);
  const [staff, setStaff] = useState<StaffList>([]);
  const [servicesError, setServicesError] = useState('');
  const [servicesRevision, setServicesRevision] = useState(0);
  const suggested =
    preset && services
      ? presetChoice(preset, services, (id) => staffForService(staff, id, me, mineId))
      : undefined;
  const [serviceId, setServiceId] = useFormDraft(
    `${draftKey}serviceId`,
    suggested?.serviceId ?? '',
  );
  const [staffId, setStaffId] = useFormDraft(`${draftKey}staffId`, suggested?.staffId ?? '');
  const firstDay = preset?.date ?? props.date;
  const [date, setDate] = useFormDraft(
    `${draftKey}date`,
    firstDay < props.today ? props.today : firstDay,
  );
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [timesRevision, setTimesRevision] = useState(0);
  const [availabilityError, setAvailabilityError] = useState('');
  const times = useMemo(
    () => (availability ? freeTimes(availability, staffId, date) : null),
    [availability, staffId, date],
  );
  const handyTimes = useMemo(() => handyFirst(times ?? []), [times]);
  const suggestedStart = preset?.time && times?.find((slot) => slot.time === preset.time)?.start;
  // null = untouched, so the suggested time still applies; '' = no time is chosen.
  const [slot, setSlot] = useFormDraft<string | null>(`${draftKey}start`, null);
  const suggesting = slot === null && !!preset?.time && date === preset.date;
  const start = slot ?? (suggesting && suggestedStart ? suggestedStart : '');
  const [skipConfirmation, setSkipConfirmation] = useFormDraft(
    `${draftKey}skipConfirmation`,
    false,
  );
  const [walkIn, setWalkIn] = useFormDraft(`${draftKey}walkIn`, false);
  const [walkInDay, setWalkInDay] = useFormDraft(`${draftKey}walkInDay`, props.today);
  const [walkInTime, setWalkInTime] = useFormDraft(`${draftKey}walkInTime`, '');
  const [paid, setPaid] = useFormDraft(`${draftKey}paid`, false);
  /** Task 227: how the walk-in paid (optional). */
  const [paidWith, setPaidWith] = useFormDraft<PaymentMethod | null>(`${draftKey}paidWith`, null);
  const [search, setSearch] = useFormDraft(`${draftKey}search`, '');
  const [serviceSearch, setServiceSearch] = useState('');
  /** The time list is open again although a time is chosen. */
  const [editingTime, setEditingTime] = useState(false);
  const [otherTime, setOtherTime] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [found, setFound] = useState<CustomerList | null>(null);
  const [searchError, setSearchError] = useState('');
  const [searchRevision, setSearchRevision] = useState(0);
  const [clientId, setClientId] = useFormDraft<string | null>(
    `${draftKey}clientId`,
    preset?.customer?.id ?? null,
  );
  const [chosenClient, setChosenClient] = useState<Client>(null);
  const [clientRevision, setClientRevision] = useState(0);
  const [clientError, setClientError] = useState('');
  const client =
    chosenClient?.id === clientId
      ? chosenClient
      : preset?.customer?.id === clientId
        ? preset.customer
        : null;
  const [name, setName] = useFormDraft(`${draftKey}name`, preset?.client.name ?? '');
  const [phone, setPhone] = useFormDraft(`${draftKey}phone`, preset?.client.phone ?? '');
  const [email, setEmail] = useFormDraft(`${draftKey}email`, preset?.client.email ?? '');
  const [note, setNote] = useFormDraft(`${draftKey}note`, '');
  const [typingClient, setTypingClient] = useFormDraft<boolean | null>(
    `${draftKey}newClient`,
    null,
  );
  const [focusClient, setFocusClient] = useState<'name' | 'phone' | null>(null);
  const [details, setDetails] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const clientPanel = useRef<ComponentRef<typeof View>>(null);
  const reduced = useReducedMotion();
  const slotAlert = useRef<ComponentRef<typeof View>>(null);
  const revealPanel = useCallback(
    (panel: typeof clientPanel) => {
      // The grid can grow after availability loads without resizing the panel.
      const content = scroll.current?.getInnerViewRef();
      if (content) {
        panel.current?.measureLayout(content, (_, y) => {
          scroll.current?.scrollTo({ y, animated: !reduced });
        });
      }
    },
    [reduced],
  );
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState<ClientProblem | 'time' | 'client' | null>(null);
  const [contactError, setContactError] = useState('');
  const [staffChanged, setStaffChanged] = useState(false);
  const [timeError, setTimeError] = useState('');
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useFormDraft<string | null>(`${draftKey}uncertain`, null);
  const [phoneLookup, setPhoneLookup] = useState<{
    input: string;
    matches: CustomerList;
    error: string;
  } | null>(null);
  const phoneFeedback = phoneLookup?.input === phone ? phoneLookup : null;
  const [busy, setBusy] = useState(false);
  const saving = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => saving.current?.abort();
  }, [api, salon.orgId, salon.locationId, draftKey]);
  const searchable = maySearchClients(me);
  // Contacts from the waiting list or an earlier draft are shown at once.
  const addingClient = !searchable || (typingClient ?? !!(name || phone));
  const restoreClientId = searchable && !client ? clientId : null;
  const mayMark =
    me.role !== 'staff' ||
    me.permissions.manageAllAppointments ||
    (me.permissions.changeOwnAppointments && staffId === mineId);

  useEffect(() => {
    const controller = screenRead(() => setServicesRevision((r) => r + 1));
    const { signal } = controller;
    setServicesError('');
    void visitRead(
      network,
      () =>
        Promise.all([
          api.services(salon.orgId, salon.locationId),
          api.staff(salon.orgId, salon.locationId),
        ]),
      signal,
    ).then(
      ([list, team]) => {
        if (signal.aborted) return;
        setServices(activeServices(list));
        setStaff(team);
      },
      (e) => {
        if (!signal.aborted) setServicesError(failure(e));
      },
    );
    return () => controller.abort();
  }, [api, salon, network, failure, servicesRevision]);

  // Android "back" closes the form instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving.current) onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const who = useMemo(
    () => (serviceId ? staffForService(staff, serviceId, me, mineId) : []),
    [staff, serviceId, me, mineId],
  );

  const service = services?.find((s) => s.id === serviceId);
  const specialist = who.find((s) => s.id === staffId);
  const hasAssignment = !!service && !!specialist;

  const permitted = me.permissions.bookOutsideHours;
  const [schedule, setSchedule] = useState<Calendar | null>(null);
  const [scheduleRevision, setScheduleRevision] = useState(0);
  const [scheduleError, setScheduleError] = useState('');
  const [outsideTime, setOutsideTime] = useFormDraft(draftKey + 'outsideTime', '');
  const outside = useMemo(
    () =>
      outsideHours(
        permitted,
        schedule,
        staffId,
        date,
        props.timeZone,
        availability?.durationMinutes ?? 0,
      ),
    [permitted, schedule, staffId, date, props.timeZone, availability],
  );
  const customStart = outside?.start(outsideTime);
  function setStart(value: string) {
    if (problem === 'time') setProblem(null);
    setOutsideTime('');
    setEditingTime(false);
    setSlot(value);
  }
  /** Another service or person: the time held in the calendar is tried again. */
  function resetStart() {
    setStart('');
    if (preset?.slot && date === preset.date) setSlot(null);
  }
  function chooseOutside(value: string) {
    setProblem(null);
    setTimeError('');
    setSlot('');
    setOtherTime(true);
    setOutsideTime(value);
  }
  // The calendar also explains why the held time is too short for the service.
  const shortSlot = !!preset?.slot && suggesting && !walkIn && !!times && !suggestedStart;
  const needsSchedule = permitted || shortSlot;
  useEffect(() => {
    setSchedule(null);
    setScheduleError('');
    if (!needsSchedule || !hasAssignment || walkIn) return;
    const controller = screenRead(() => setScheduleRevision((r) => r + 1));
    const { signal } = controller;
    void visitRead(
      network,
      () => api.calendar(salon.orgId, salon.locationId, date, signal),
      signal,
    ).then(
      (result) => !signal.aborted && setSchedule(result),
      (e) => !signal.aborted && setScheduleError(failure(e)),
    );
    return () => {
      controller.abort();
    };
  }, [api, salon, date, needsSchedule, hasAssignment, walkIn, network, failure, scheduleRevision]);

  function chooseService(id: string) {
    setTimeError('');
    setStaffChanged(false);
    setServiceSearch('');
    setServiceId(id);
    resetStart();
    if (!id) return;
    const options = staffForService(staff, id, me, mineId);
    const known = [staffId, preset?.staffId, props.staffId].find((person) =>
      options.some((option) => option.id === person),
    );
    setStaffId(known ?? (options.length === 1 ? options[0]!.id : ''));
  }

  function changeClient() {
    setClientId(null);
    setChosenClient(null);
    setName('');
    setPhone('');
    setEmail('');
    setPhoneLookup(null);
    setProblem(null);
    setTypingClient(false);
  }

  function addClient() {
    const typed = newClientFrom(search);
    if (typed.name) setName(typed.name);
    if (typed.phone) setPhone(typed.phone);
    if (typed.email) setEmail(typed.email);
    setProblem(null);
    setSearch('');
    setFocusClient(typed.name ? 'phone' : 'name');
    setTypingClient(true);
  }

  function refreshMismatchedAssignment(error: unknown) {
    if (!(error instanceof ApiError) || error.code !== 'STAFF_SERVICE_MISMATCH') return false;
    setStaffId('');
    setStart('');
    setServices(null);
    setStaffChanged(true);
    setServicesRevision((revision) => revision + 1);
    return true;
  }
  const onAvailabilityError = useEffectEvent((error: unknown) => {
    if (!refreshMismatchedAssignment(error)) setAvailabilityError(failure(error));
  });

  useEffect(() => {
    setAvailability(null);
    setAvailabilityError('');
    if (!hasAssignment || walkIn) return;
    const controller = screenRead(() => setTimesRevision((r) => r + 1));
    const { signal } = controller;
    void visitRead(
      network,
      () => api.availability(salon.orgId, salon.locationId, { serviceId, staffId, date }),
      signal,
    ).then(
      (result) => !signal.aborted && setAvailability(result),
      (e) => !signal.aborted && onAvailabilityError(e),
    );
    return () => {
      controller.abort();
    };
  }, [api, salon, serviceId, staffId, hasAssignment, date, walkIn, network, t, timesRevision]);

  // Only the choice is drafted. Read the current name and visible phone when returning to it.
  useEffect(() => {
    if (!restoreClientId) return;
    const controller = screenRead(() => setClientRevision((r) => r + 1));
    const { signal } = controller;
    setClientError('');
    void visitRead(network, () => api.customer(salon.orgId, restoreClientId), signal).then(
      ({ id, name, phone }) => !signal.aborted && setChosenClient({ id, name, phone }),
      (e) => !signal.aborted && setClientError(failure(e)),
    );
    return () => {
      controller.abort();
    };
  }, [api, salon.orgId, restoreClientId, network, failure, clientRevision]);

  const walkInClock = walkIn && paid && hasAssignment ? readTime(walkInTime) : null;
  const price = useWalkInPrice(
    api,
    salon,
    props.timeZone,
    t,
    walkInClock
      ? {
          serviceId,
          staffId,
          start: new Date(localToIso(walkInDay, walkInClock, props.timeZone)).toISOString(),
        }
      : null,
  );
  const unpriced = price.needed && !price.quote;

  const query = search.trim();
  // Clients of the salon as the owner or manager types (from 2 characters).
  useEffect(() => {
    setFound(null);
    setSearchError('');
    if (!searchable || query.length < 2) return;
    const controller = screenRead(() => setSearchRevision((r) => r + 1));
    const { signal } = controller;
    const timer = setTimeout(() => {
      void visitRead(network, () => api.customers(salon.orgId, query, 20), signal).then(
        (list) => !signal.aborted && setFound(list),
        (e) => !signal.aborted && setSearchError(failure(e)),
      );
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, salon.orgId, query, searchable, network, failure, searchRevision]);

  function finish(visit: Pick<AppointmentDetail, 'id' | 'date'>) {
    // A partial response may still mean the server booked the visit.
    if (
      typeof visit?.id !== 'string' ||
      !visit.id.trim() ||
      typeof visit.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(visit.date)
    ) {
      throw new Error('Incomplete visit confirmation');
    }
    if (preset?.waitlistId) rememberWaitlistBooking(api, preset.waitlistId);
    clearDraft();
    props.onCreated(visit);
  }

  async function save() {
    if (saving.current || unpriced) return;
    setContactError('');
    setAttempt((value) => value + 1);
    setProblem(null);
    setTimeError('');
    setError('');
    let when = customStart ?? start;
    if (walkIn) {
      const time = readTime(walkInTime);
      if (!time) return setProblem('time');
      when = new Date(localToIso(walkInDay, time, props.timeZone)).toISOString();
    } else if (!when) {
      return setProblem('time');
    }
    let customer: { id: string } | { name: string; phone: string; email?: string };
    if (client) {
      customer = { id: client.id };
    } else {
      if (!addingClient || (!name.trim() && !phone.trim())) return setProblem('client');
      const checked = checkNewClient({ name, phone, email }, dialForTimeZone(props.timeZone));
      if (checked.ok) {
        customer = checked.customer;
      } else if (walkIn && checked.problem === 'phone' && !phone.trim() && !email.trim()) {
        // The name has passed validation. A walk-in needs no contact for a confirmation.
        customer = { name: name.trim().replace(/\s+/g, ' '), phone: '' };
      } else {
        return setProblem(checked.problem);
      }
    }
    const body = newAppointmentBody({
      serviceId,
      staffId,
      start: when,
      allowOutsideHours: !!customStart,
      skipConfirmation,
      client: customer,
      locale: props.locale,
      note,
      walkIn: walkIn ? { paid, method: paidWith, dueGrosze: price.quote?.dueGrosze } : null,
    });
    const submission = JSON.stringify(body);
    const retry = uncertain === submission;
    const available = walkIn || !!customStart || times?.some((slot) => slot.start === when);
    if (!available && !retry) return setProblem('time');
    const controller = new AbortController();
    saving.current = controller;
    const { signal } = controller;
    setBusy(true);
    setPhoneLookup(null);
    let sending = false;
    async function findSaved() {
      const calendar = await visitRead(
        network,
        () => api.calendar(salon.orgId, salon.locationId, walkIn ? walkInDay : date),
        signal,
      );
      return signal.aborted ? undefined : findSubmittedVisit(calendar.appointments, body);
    }
    try {
      if (retry) {
        const saved = await findSaved();
        if (signal.aborted) return;
        if (saved) {
          finish(saved);
          return;
        }
        if (!available) return setProblem('time');
      }
      if (
        'phone' in customer &&
        customer.phone &&
        searchable &&
        me.permissions.viewClientContacts
      ) {
        const normalized = customer.phone;
        try {
          const candidates = await visitRead(
            network,
            () => api.customers(salon.orgId, normalized),
            signal,
          );
          if (signal.aborted) return;
          const matches = candidates.filter((c) => c.phone === normalized);
          if (matches.length) {
            setPhoneLookup({ input: phone, matches, error: t.clientCard.phoneExists });
            return;
          }
        } catch (e) {
          if (signal.aborted) return;
          setPhoneLookup({ input: phone, matches: [], error: failure(e) });
          return;
        }
      }
      // Reconcile an uncertain save first: the client may now be booked by that request.
      if (preset?.waitlistId) {
        const list = await visitRequest(
          api.waitlist(salon.orgId, salon.locationId, preset.date),
          signal,
        );
        if (signal.aborted) return;
        const entry = waitlistOfDay(list, preset.date).find(
          (item) => item.id === preset.waitlistId,
        );
        if (!entry || !canBookEntry(displayedEntry(api, entry))) {
          setError(waitlistChanged[props.locale]);
          return;
        }
      }
      sending = true;
      const created = await visitRequest(
        api.createAppointment(salon.orgId, salon.locationId, body),
        signal,
      );
      if (!signal.aborted) finish(created);
    } catch (e) {
      if (signal.aborted) return;
      if (sending && (!(e instanceof ApiError) || e.status >= 500 || e.status < 300)) {
        setUncertain(submission);
      }
      if (refreshMismatchedAssignment(e)) return;
      if (sending && price.refused(e)) return setError(t.checkout.changed);
      const field = sending && !client && newClientErrorField(e);
      if (field) {
        setContactError(errorText(e, t));
        setProblem(field);
        return;
      }
      const kind = createProblem(e);
      if (kind === 'taken' && retry && sending) {
        // A slow server may have finished the first save only now: the time is taken by this
        // very visit, and choosing another one would book the client twice.
        try {
          const saved = await findSaved();
          if (signal.aborted) return;
          if (saved) {
            finish(saved);
            return;
          }
        } catch (cause) {
          if (!signal.aborted) setError(failure(cause));
          return;
        }
      }
      if (kind === 'other' || kind === 'forbidden') {
        setError(kind === 'other' ? failure(e) : n.problem.forbidden);
      } else {
        setTimeError(n.problem[kind]);
        // "The client has already been" is there.
        if (kind === 'past') setOtherTime(true);
      }
      if (!walkIn && (kind === 'taken' || kind === 'outsideHours' || kind === 'past')) {
        setStart('');
        setScheduleRevision((revision) => revision + 1);
        setTimesRevision((revision) => revision + 1);
      }
    } finally {
      saving.current = null;
      setBusy(false);
    }
  }

  const clientIssue = clientFieldProblem(attempt, problem);
  const slotError =
    problem === 'time'
      ? outside && outsideTime
        ? readTime(outsideTime)
          ? n.chooseOutside
          : clockText(n.badTime)
        : n.pickTime
      : timeError;

  useEffect(() => {
    if (!slotError || walkIn || (outside && outsideTime)) return;
    Keyboard.dismiss();
    const frame = requestAnimationFrame(() => revealPanel(slotAlert));
    return () => cancelAnimationFrame(frame);
  }, [slotError, attempt, walkIn, outside, outsideTime, revealPanel]);

  // Browser text scaling can differ from the system font scale.
  const [largeText, setLargeText] = useState(false);
  const phoneLabel = `${n.phone} (+${dialForTimeZone(props.timeZone)})`;
  // Held in the calendar: the person and the time are the title while the service is chosen.
  const held =
    !service && preset?.slot && (!staffId || staffId === preset.staffId) ? preset : undefined;
  const heading = (
    <>
      <Text
        aria-hidden
        accessible={false}
        style={[{ color: colors.text }, styles.measure]}
        onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height > 32)}
      >
        M
      </Text>
      <View style={styles.row}>
        <Button kind="link" label={n.back} disabled={busy} onPress={onBack} />
      </View>
      {held ? (
        <View>
          <Heading>
            {[
              staff.find((s) => s.id === held.staffId)?.displayName,
              held.time && clockText(held.time),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Heading>
          <Text style={styles.muted}>{dayTitle(held.date, props.locale)}</Text>
        </View>
      ) : (
        <Heading>{n.title}</Heading>
      )}
    </>
  );
  const serviceError = staffChanged && services ? t.services.conflict : undefined;
  const serviceErrorId = useId();
  if (!service) {
    const offered = held
      ? services?.filter((s) => s.staffIds.includes(held.staffId!))
      : (services ?? undefined);
    const listed =
      offered &&
      matching(
        offered.map((s) => ({ ...s, label: s.name })),
        serviceSearch,
      );
    return (
      <FlatList
        key="services"
        role="group"
        accessibilityLabel={n.service}
        aria-invalid={!!serviceError}
        aria-describedby={serviceError ? serviceErrorId : undefined}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.choices}>
            {heading}
            {held ? null : <Text style={styles.section}>{n.service}</Text>}
            {offered && offered.length > (held ? 0 : SEARCH_FROM) ? (
              <FormField
                accessibilityLabel={n.findService}
                placeholder={n.findService}
                value={serviceSearch}
                onChangeText={setServiceSearch}
                style={styles.input}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          servicesError ? (
            <View style={styles.choices}>
              <ErrorText>{servicesError}</ErrorText>
              <Button
                kind="secondary"
                label={t.day.refresh}
                onPress={() => setServicesRevision((r) => r + 1)}
              />
            </View>
          ) : (
            <Text style={styles.muted}>
              {!offered ? t.loading : offered.length ? n.noServiceFound : n.noServices}
            </Text>
          )
        }
        ListFooterComponent={
          serviceError ? <FieldError nativeID={serviceErrorId} message={serviceError} /> : undefined
        }
        ListHeaderComponentStyle={gaps.header}
        ItemSeparatorComponent={gaps.row}
        ListFooterComponentStyle={gaps.footer}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={3}
        data={listed}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <Option
            label={item.name}
            detail={`${item.durationMinutes} ${t.visit.minutes}`}
            price={shortPrice(item.priceGrosze, salon.currency, props.locale)}
            onPress={() => chooseService(item.id)}
          />
        )}
      />
    );
  }
  const header = (
    <>
      {heading}
      <ChoiceGroup label={n.service} error={serviceError}>
        <Chosen
          disabled={busy}
          label={`${service.name} · ${service.durationMinutes} ${t.visit.minutes}`}
          change={n.change}
          field={n.service}
          onChange={() => chooseService('')}
        />
      </ChoiceGroup>
    </>
  );

  if (!specialist && who.length) {
    return (
      <FlatList
        key="staff"
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.choices}>
            {header}
            <Text style={styles.section}>{n.staff}</Text>
          </View>
        }
        ListHeaderComponentStyle={gaps.header}
        ItemSeparatorComponent={gaps.row}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={2}
        data={who}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <Option
            label={item.displayName}
            onPress={() => {
              setStaffChanged(false);
              setStaffId(item.id);
            }}
          />
        )}
      />
    );
  }

  const chosenSlot = times?.find((s) => s.start === start);
  // A saved time is shown at once and checked when the free times arrive.
  const chosenTime = customStart
    ? `${clockText(readTime(outsideTime)!)} · ${n.outsideWork}`
    : chosenSlot
      ? (chosenSlot.label ?? clockText(chosenSlot.time))
      : start && (!times || uncertain)
        ? clockText(timeIn(start, props.timeZone))
        : suggesting && !times && !outsideTime
          ? clockText(preset.time!)
          : null;
  const timeOpen = !chosenTime || editingTime || !!slotError || !!availabilityError;
  const otherOpen = otherTime || !!outsideTime;
  const hasOther = mayMark || !!outside || (permitted && !!scheduleError);
  const shortage =
    shortSlot && !otherOpen && preset?.time && staffId === preset.staffId ? preset.time : null;
  const near = shortage && times ? timesNear(times, shortage) : null;

  function shortageText(time: string) {
    if (!schedule && !scheduleError) return t.loading;
    const short =
      schedule && slotShortage(schedule, staffId, date, time, availability!.durationMinutes);
    if (!short) return fill(n.slotBusy, { time: clockText(time) });
    return fill(short.endOfShift ? n.shortShift : n.shortGap, {
      count: String(short.missing),
      name: specialist!.displayName,
      time: short.until,
    });
  }

  function pickSlot(value: string) {
    setTimeError('');
    setStart(value);
    requestAnimationFrame(() => revealPanel(clientPanel));
  }

  function changeDay(days: number) {
    setTimeError('');
    setDate(addDays(date, days));
    setStart('');
  }

  const timeButtons = (list: NonNullable<typeof times>, wide = false) => (
    <View style={styles.times}>
      {list.map((s) => (
        <View
          key={s.start}
          style={[styles.timeCell, (wide || largeText || s.label) && styles.wideCell]}
        >
          <Pressable
            accessibilityLabel={s.label ?? clockText(s.time)}
            disabled={busy}
            accessibilityRole="button"
            aria-pressed={start === s.start}
            accessibilityState={{ selected: start === s.start }}
            onPress={() => pickSlot(s.start)}
            style={[styles.time, start === s.start && styles.timeChosen]}
          >
            <Text style={[styles.timeText, start === s.start && { color: colors.onAccent }]}>
              {s.label ?? clockText(s.time)}
            </Text>
          </Pressable>
        </View>
      ))}
    </View>
  );

  const walkInCheck = mayMark ? (
    <Check
      largeText={largeText}
      label={n.walkIn}
      checked={walkIn}
      disabled={busy}
      onPress={() => {
        setTimeError('');
        setOtherTime(true);
        setWalkIn(!walkIn);
        setStart('');
        setPaid(false);
      }}
    />
  ) : null;

  const walkInFields = (
    <View style={styles.choices}>
      {walkInCheck}
      <Text style={styles.muted}>{n.walkInHint}</Text>
      <View style={styles.row}>
        {walkInDays(props.today).map((d, i) => (
          <Button
            key={d}
            disabled={busy}
            selected={walkInDay === d}
            kind={walkInDay === d ? 'primary' : 'secondary'}
            label={i === 0 ? n.today : n.yesterday}
            onPress={() => {
              setTimeError('');
              if (problem === 'time') setProblem(null);
              setWalkInDay(d);
            }}
          />
        ))}
      </View>
      <Text style={styles.label}>{clockText(n.startTime)}</Text>
      <FormField
        editable={!busy}
        submitAttempt={attempt}
        error={problem === 'time' ? clockText(n.badTime) : timeError || undefined}
        accessibilityLabel={clockText(n.startTime)}
        value={walkInTime}
        {...clockField()}
        onChangeText={(value) => {
          setProblem(null);
          setTimeError('');
          setWalkInTime(value);
        }}
        style={styles.input}
      />
      <Check
        largeText={largeText}
        label={n.paid}
        checked={paid}
        disabled={busy}
        onPress={() => setPaid(!paid)}
      />
      {paid ? (
        <PaymentMethodPicker t={t} value={paidWith} disabled={busy} onChange={setPaidWith} />
      ) : null}
      {price.needed ? (
        <WalkInPrice
          lines={
            price.quote
              ? walkInLines(price.quote, salon.currency, props.locale, t.accounting.total)
              : []
          }
          error={price.error}
          retry={t.day.refresh}
          onRetry={price.again}
        />
      ) : null}
    </View>
  );

  /** Before or after work, a typed time and "the client has already been". */
  const otherTimes = (
    <View style={styles.choices}>
      {permitted && scheduleError ? (
        <>
          <ErrorText>{scheduleError}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            onPress={() => setScheduleRevision((r) => r + 1)}
          />
        </>
      ) : null}
      {outside ? (
        <>
          <View style={styles.row}>
            {(
              [
                [outside.before, n.beforeWork],
                [outside.after, n.afterWork],
              ] as const
            ).map(([time, label]) =>
              time ? (
                <Button
                  key={label}
                  kind="secondary"
                  selected={outsideTime === clockText(time)}
                  disabled={busy}
                  label={label}
                  onPress={() => {
                    chooseOutside(clockText(time));
                    setEditingTime(false);
                    requestAnimationFrame(() => revealPanel(clientPanel));
                  }}
                />
              ) : null,
            )}
          </View>
          <Text style={styles.muted}>
            {customStart ? clockText(readTime(outsideTime)!) + ' · ' : ''}
            {n.outsideWork}
          </Text>
          <Text style={styles.label}>{clockText(n.startTime)}</Text>
          <FormField
            editable={!busy}
            submitAttempt={attempt}
            error={outsideTime ? slotError : undefined}
            accessibilityLabel={n.outsideWork}
            value={outsideTime}
            {...clockField()}
            onChangeText={(value) => {
              // Stay open while the time is being typed.
              setEditingTime(true);
              chooseOutside(value);
            }}
            onSubmitEditing={() => {
              if (customStart) setEditingTime(false);
            }}
            style={styles.input}
          />
        </>
      ) : null}
      {walkInCheck}
    </View>
  );

  const freeTimeList = (
    <>
      <View style={styles.days}>
        <Button
          kind="secondary"
          label="‹"
          a11yLabel={n.previousDay}
          disabled={busy || date <= props.today}
          onPress={() => changeDay(-1)}
        />
        <Text style={styles.dayName}>{dayTitle(date, props.locale)}</Text>
        <Button
          kind="secondary"
          label="›"
          a11yLabel={n.nextDay}
          disabled={busy}
          onPress={() => changeDay(1)}
        />
      </View>
      {availabilityError ? (
        <>
          <ErrorText>{availabilityError}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            a11yLabel={`${t.day.refresh}: ${n.time}`}
            onPress={() => setTimesRevision((r) => r + 1)}
          />
        </>
      ) : !times ? (
        <Text style={styles.muted}>{t.loading}</Text>
      ) : times.length === 0 ? (
        <Text style={styles.muted}>{n.noTimes}</Text>
      ) : (
        (handyTimes
          ? ([
              [handyWords[props.locale].recommended, handyTimes.recommended],
              [handyWords[props.locale].other, handyTimes.other],
            ] as const)
          : ([['', times]] as const)
        ).map(([title, list]) =>
          list.length ? (
            <View key={title} role={title ? 'group' : undefined} aria-label={title || undefined}>
              {title ? <Text style={styles.muted}>{title}</Text> : null}
              {timeButtons(list)}
            </View>
          ) : null,
        )
      )}
      {otherOpen ? (
        otherTimes
      ) : hasOther ? (
        <View style={styles.centred}>
          <Button
            kind="link"
            label={n.otherTime}
            expanded={false}
            disabled={busy}
            onPress={() => setOtherTime(true)}
          />
        </View>
      ) : null}
    </>
  );

  const timeStep = walkIn ? (
    walkInFields
  ) : (
    <ChoiceGroup
      label={n.time}
      error={outside && outsideTime ? undefined : slotError}
      alertRef={slotAlert}
    >
      {!timeOpen ? (
        <Chosen
          disabled={busy}
          label={`${dayLabel(date, props.locale)} · ${chosenTime}`}
          field={n.time}
          change={n.change}
          onChange={() => setEditingTime(true)}
        />
      ) : shortage && near ? (
        <>
          <Text style={styles.reason}>
            {shortageText(shortage)}
            {near.times.length ? ` ${near.earlier ? n.freeEarlier : n.freeLater}` : ''}
          </Text>
          {near.times.length ? timeButtons(near.times, true) : null}
          <View style={styles.centred}>
            <Button
              kind="link"
              label={n.otherTime}
              expanded={false}
              disabled={busy}
              onPress={() => setOtherTime(true)}
            />
          </View>
        </>
      ) : (
        freeTimeList
      )}
    </ChoiceGroup>
  );

  const clientSearch = (
    <>
      <Text style={styles.fieldLabel}>{n.search}</Text>
      <FormField
        editable={!busy}
        submitAttempt={attempt}
        error={clientIssue?.problem === 'client' ? n.pickClient : searchError || undefined}
        accessibilityLabel={n.search}
        value={search}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        onChangeText={(value) => {
          setSearch(value);
          if (problem === 'client') setProblem(null);
        }}
        style={[styles.input, searchFocused && styles.focused]}
      />
      {searchError ? (
        <Button
          kind="secondary"
          label={t.day.refresh}
          onPress={() => setSearchRevision((r) => r + 1)}
        />
      ) : null}
      {query.length === 1 ? <Text style={styles.muted}>{n.searchHint}</Text> : null}
      {found?.length === 0 ? <Text style={styles.muted}>{n.noResults}</Text> : null}
      {found?.map((c) => (
        <Option
          key={c.id}
          disabled={busy}
          label={c.name}
          detail={(c.phone && usPhone(c.phone)) ?? c.email ?? undefined}
          onPress={() => {
            setProblem(null);
            setChosenClient({ id: c.id, name: c.name, phone: c.phone });
            setClientId(c.id);
            setSearch('');
          }}
        />
      ))}
      {/* Also under the matches: another person can have the same name. */}
      {found || searchError ? (
        <Button kind="secondary" label={n.addClient} disabled={busy} onPress={addClient} />
      ) : null}
    </>
  );

  const newClientFields = (
    <View style={styles.fields}>
      <View style={[styles.row, styles.between]}>
        <Text style={styles.fieldLabel}>{n.newClient}</Text>
        {searchable ? (
          <Button kind="link" label={n.changeClient} disabled={busy} onPress={changeClient} />
        ) : null}
      </View>
      {largeText && <Text style={styles.label}>{n.name}</Text>}
      <FormField
        editable={!busy}
        autoFocus={focusClient === 'name'}
        submitAttempt={attempt}
        error={
          clientIssue?.problem === 'name'
            ? contactError || n.badName
            : clientIssue?.problem === 'client'
              ? n.pickClient
              : undefined
        }
        accessibilityLabel={n.name}
        placeholder={largeText ? undefined : n.name}
        value={name}
        maxLength={100}
        onChangeText={(value) => {
          setName(value);
          // Clearing the fields must not close them.
          setTypingClient(true);
          if (problem === 'name' || problem === 'client') setProblem(null);
        }}
        style={styles.input}
      />
      {largeText && <Text style={styles.label}>{phoneLabel}</Text>}
      <FormField
        editable={!busy}
        autoFocus={focusClient === 'phone'}
        submitAttempt={attempt}
        error={
          clientIssue?.field === 'phone'
            ? contactError || phoneExample(n.badPhone)
            : phoneFeedback?.error
        }
        accessibilityLabel={n.phone}
        placeholder={largeText ? undefined : phoneLabel}
        value={phone}
        inputMode="tel"
        maxLength={20}
        onChangeText={(value) => {
          setPhone(value);
          setTypingClient(true);
          setPhoneLookup(null);
          if (problem === 'phone' || problem === 'client') setProblem(null);
        }}
        style={styles.input}
      />
      {phoneFeedback?.matches.map((match) => (
        <Option
          key={match.id}
          disabled={busy}
          label={match.name}
          detail={match.phone ? usPhone(match.phone) : undefined}
          onPress={() => {
            setProblem(null);
            setChosenClient(match);
            setClientId(match.id);
            setPhoneLookup(null);
          }}
        />
      ))}
    </View>
  );

  const clientStep = client ? (
    <Chosen
      disabled={busy}
      label={client.phone ? `${client.name} · ${usPhone(client.phone)}` : client.name}
      change={n.changeClient}
      onChange={changeClient}
    />
  ) : restoreClientId ? (
    <View>
      {clientError ? (
        <>
          <ErrorText>{clientError}</ErrorText>
          <Button
            kind="secondary"
            label={t.day.refresh}
            a11yLabel={`${t.day.refresh}: ${n.client}`}
            onPress={() => setClientRevision((r) => r + 1)}
          />
        </>
      ) : (
        <Text style={styles.muted}>{t.loading}</Text>
      )}
      <Button kind="link" label={n.changeClient} onPress={changeClient} />
    </View>
  ) : addingClient ? (
    newClientFields
  ) : (
    clientSearch
  );

  // An existing client keeps the email on their card.
  const newContact = !client && !restoreClientId;
  const detailsOpen = details || !!note || (newContact && !!email);
  const detailFields = (
    <View style={styles.fields}>
      {newContact ? (
        <>
          <Text style={styles.label}>{n.email}</Text>
          <FormField
            editable={!busy}
            submitAttempt={attempt}
            error={clientIssue?.field === 'email' ? contactError || n.badEmail : undefined}
            accessibilityLabel={n.email}
            value={email}
            inputMode="email"
            autoCapitalize="none"
            maxLength={254}
            onChangeText={(value) => {
              setDetails(true);
              setEmail(value);
              if (problem === 'email') setProblem(null);
            }}
            style={styles.input}
          />
        </>
      ) : null}
      {largeText && <Text style={styles.label}>{n.note}</Text>}
      <FormField
        editable={!busy}
        accessibilityLabel={n.note}
        placeholder={largeText ? undefined : n.note}
        value={note}
        maxLength={500}
        multiline
        onChangeText={(value) => {
          setDetails(true);
          setNote(value);
        }}
        style={[styles.input, { minHeight: 64 }]}
      />
    </View>
  );

  return (
    <VisitActionLayout
      scrollRef={scroll}
      contentStyle={styles.screen}
      action={
        specialist ? (
          <Button
            label={saveVisitLabel(
              n.save,
              price.quote?.dueGrosze ?? service.priceGrosze,
              salon.currency,
              priceLocale(salon.currency, props.locale),
            )}
            busy={busy}
            disabled={!!restoreClientId || (!walkIn && !times) || unpriced}
            onPress={() => void save()}
          />
        ) : null
      }
      error={error ? <ErrorText>{error}</ErrorText> : null}
    >
      {header}
      {specialist ? (
        <>
          <Chosen
            disabled={busy}
            label={specialist.displayName}
            field={n.staff}
            change={who.length > 1 ? n.change : null}
            onChange={() => {
              setTimeError('');
              setStaffId('');
              resetStart();
            }}
          />
          {timeStep}
          <View ref={clientPanel} collapsable={false} style={styles.choices}>
            {clientStep}
          </View>
          {!walkIn && (
            <View>
              <Check
                largeText={largeText}
                label={notifications.skipConfirmation}
                checked={skipConfirmation}
                disabled={busy}
                onPress={() => setSkipConfirmation(!skipConfirmation)}
              />
              <Text style={styles.muted}>{notifications.reminders}</Text>
            </View>
          )}
          {detailsOpen ? (
            detailFields
          ) : (
            <View style={styles.row}>
              <Button
                kind="link"
                label={newContact ? n.more : n.moreNote}
                expanded={false}
                disabled={busy}
                onPress={() => setDetails(true)}
              />
            </View>
          )}
        </>
      ) : (
        <Text style={styles.muted}>{n.noStaff}</Text>
      )}
    </VisitActionLayout>
  );
}

function ChoiceGroup({
  label,
  alertRef,
  error,
  children,
}: {
  label: string;
  alertRef?: React.RefObject<ComponentRef<typeof View> | null>;
  error?: string;
  children: ReactNode;
}) {
  const errorId = useId();
  return (
    <View
      role="group"
      accessibilityLabel={label}
      aria-invalid={!!error}
      aria-describedby={error ? errorId : undefined}
      style={[styles.choices, error && styles.invalidChoices]}
    >
      {children}
      {error ? (
        <View ref={alertRef} collapsable={false}>
          <FieldError nativeID={errorId} message={error} />
        </View>
      ) : null}
    </View>
  );
}

function Option(props: {
  disabled?: boolean;
  label: string;
  detail?: string;
  price?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      accessibilityLabel={[props.label, props.detail, props.price].filter(Boolean).join(' · ')}
      onPress={props.onPress}
      style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
    >
      <View style={styles.optionName}>
        <Text style={styles.optionText}>{props.label}</Text>
        {props.detail ? <Text style={styles.muted}>{props.detail}</Text> : null}
      </View>
      {props.price ? <Text style={styles.optionText}>{props.price}</Text> : null}
    </Pressable>
  );
}

export function Chosen(props: {
  label: string;
  field?: string;
  change: string | null;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <View style={[styles.option, styles.chosen]}>
      <Text style={[styles.optionText, styles.chosenText]}>✓ {props.label}</Text>
      {props.change ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.field ? `${props.change}: ${props.field}` : props.change}
          accessibilityState={{ disabled: props.disabled }}
          disabled={props.disabled}
          onPress={props.onChange}
          style={({ pressed }) => [styles.change, (props.disabled || pressed) && { opacity: 0.6 }]}
        >
          <Text style={styles.changeText}>{props.change}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Check(props: {
  largeText: boolean;
  label: string;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      onPress={props.onPress}
      style={styles.check}
    >
      <Text style={[styles.box, props.largeText && styles.largeBox, props.checked && styles.boxOn]}>
        {props.checked ? '✓' : ''}
      </Text>
      <Text style={[styles.optionText, { flexShrink: 1, fontWeight: '500' }]}>{props.label}</Text>
    </Pressable>
  );
}

const gaps = listGap(10);

const styles = themedStyles(() => ({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 10 },
  list: { flexGrow: 1, backgroundColor: colors.background, padding: 16 },
  measure: { position: 'absolute', opacity: 0, fontSize: 18 },
  fields: { gap: 8 },
  centred: { alignItems: 'center' },
  between: { flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: {
    marginTop: 4,
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  fieldLabel: { marginTop: 4, fontSize: 16, fontWeight: '700', color: colors.ink },
  reason: { fontSize: 16, color: colors.ink },
  days: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayName: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.ink },
  option: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  optionName: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, gap: 2 },
  chosen: { paddingVertical: 0 },
  // Large text moves the action to its own line instead of squeezing the choice.
  chosenText: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, paddingVertical: 8 },
  change: { minWidth: 44, minHeight: 44, maxWidth: '100%', justifyContent: 'center' },
  changeText: { fontSize: 15, fontWeight: '600', color: colors.muted },
  optionText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  choices: { gap: 10 },
  invalidChoices: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 8 },
  times: { flexDirection: 'row', flexWrap: 'wrap', margin: -4 },
  timeCell: { width: '25%', padding: 4 },
  wideCell: { width: '50%' },
  time: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  timeChosen: { backgroundColor: colors.accent, borderColor: colors.accent },
  timeText: {
    maxWidth: '100%',
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 6,
    textAlign: 'center',
    lineHeight: 20,
    color: colors.onAccent,
    fontWeight: '700',
  },
  largeBox: { minWidth: 40, minHeight: 40, lineHeight: 36 },
  boxOn: { backgroundColor: colors.accent },
  input: {
    minWidth: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  focused: { borderColor: colors.accent, borderWidth: 2, padding: 11 },
}));
