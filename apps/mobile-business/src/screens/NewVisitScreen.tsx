import { useReducedMotion } from '../useReducedMotion';
import { saveVisitLabel } from './visitPrimaryAction';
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
import {
  BackHandler,
  FlatList,
  StyleSheet,
  Text,
  Keyboard,
  View,
  type ScrollViewInstance,
} from 'react-native';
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
import { addDays, dayTitle, formatPrice } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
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
  parseTime,
  staffForService,
  walkInDays,
  type ClientProblem,
  type MyRights,
} from '../newVisit';
import { outsideHours } from '../outsideHours';
import { dialForTimeZone } from '../phone';
import { screenRead, type BusinessNetwork } from '../network';
import { BusinessNetworkContext, Button, colors, ErrorText, Heading, Pressable } from '../ui';
import {
  canBookEntry,
  displayedEntry,
  waitlistChanged,
  rememberWaitlistBooking,
  presetChoice,
  type NewVisitPreset,
} from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import type { PaymentMethod } from '../payment';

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

/**
 * "New visit" (task 17a): service → specialist → day and free time (or "the client has already
 * been": today or yesterday, any time) → client (found in the base, or new) → save.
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
  /**
   * Task 94: a client from the waiting list — service, specialist, day and contacts filled in.
   * Task 223: "Umów ponownie" — the same, with the client from the base and the visit's time.
   */
  preset?: NewVisitPreset;
  onBack: () => void;
  onCreated: (visit: Pick<AppointmentDetail, 'id' | 'date'>) => void;
}) {
  const { api, t, salon, me, mineId, onBack, preset } = props;
  const n = t.newVisit;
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
        preset.customer ? 'rebook' : 'waitlist',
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
  const suggestedStart = preset?.time && times?.find((slot) => slot.time === preset.time)?.start;
  const [start, setSlot] = useFormDraft(`${draftKey}start`, suggestedStart ?? '');
  const [walkIn, setWalkIn] = useFormDraft(`${draftKey}walkIn`, false);
  const [walkInDay, setWalkInDay] = useFormDraft(`${draftKey}walkInDay`, props.today);
  const [walkInTime, setWalkInTime] = useFormDraft(`${draftKey}walkInTime`, '');
  const [paid, setPaid] = useFormDraft(`${draftKey}paid`, false);
  /** Task 227: how the walk-in paid (optional). */
  const [paidWith, setPaidWith] = useFormDraft<PaymentMethod | null>(`${draftKey}paidWith`, null);
  const [search, setSearch] = useFormDraft(`${draftKey}search`, '');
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
  const saving = useRef(false);
  const searchable = maySearchClients(me);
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
    setSlot(value);
  }
  function chooseOutside(value: string) {
    setProblem(null);
    setTimeError('');
    setSlot('');
    setOutsideTime(value);
  }
  useEffect(() => {
    setSchedule(null);
    setScheduleError('');
    if (!permitted || !hasAssignment || walkIn) return;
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
  }, [api, salon, date, permitted, hasAssignment, walkIn, network, failure, scheduleRevision]);

  const chooseService = (id: string) => {
    setTimeError('');
    setStaffChanged(false);
    setServiceId(id);
    setStart('');
    const options = staffForService(staff, id, me, mineId);
    setStaffId(options.length === 1 ? options[0]!.id : '');
  };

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
    if (preset?.waitlistId) rememberWaitlistBooking(api, preset.waitlistId);
    clearDraft();
    props.onCreated(visit);
  }

  async function save() {
    if (saving.current) return;
    setContactError('');
    setAttempt((value) => value + 1);
    setProblem(null);
    setTimeError('');
    setError('');
    let when = customStart ?? start;
    if (walkIn) {
      const time = parseTime(walkInTime);
      if (!time) return setProblem('time');
      when = new Date(localToIso(walkInDay, time, props.timeZone)).toISOString();
    } else if (!when) {
      return setProblem('time');
    }
    let customer: { id: string } | { name: string; phone: string; email?: string };
    if (client) {
      customer = { id: client.id };
    } else {
      if (!name.trim() && !phone.trim()) return setProblem('client');
      const checked = checkNewClient({ name, phone, email }, dialForTimeZone(props.timeZone));
      if (!checked.ok) return setProblem(checked.problem);
      customer = checked.customer;
    }
    const body = newAppointmentBody({
      serviceId,
      staffId,
      start: when,
      allowOutsideHours: !!customStart,
      client: customer,
      locale: props.locale,
      note,
      walkIn: walkIn ? { paid, method: paidWith } : null,
    });
    const submission = JSON.stringify(body);
    const retry = uncertain === submission;
    const available = walkIn || !!customStart || times?.some((slot) => slot.start === when);
    if (!available && !retry) return setProblem('time');
    saving.current = true;
    setBusy(true);
    setPhoneLookup(null);
    let sending = false;
    try {
      if (retry) {
        const calendar = await visitRead(network, () =>
          api.calendar(salon.orgId, salon.locationId, walkIn ? walkInDay : date),
        );
        const saved = findSubmittedVisit(calendar.appointments, body);
        if (saved) {
          finish(saved);
          return;
        }
        if (!available) return setProblem('time');
      }
      if ('phone' in customer && searchable && me.permissions.viewClientContacts) {
        const normalized = customer.phone;
        try {
          const candidates = await visitRead(network, () => api.customers(salon.orgId, normalized));
          const matches = candidates.filter((c) => c.phone === normalized);
          if (matches.length) {
            setPhoneLookup({ input: phone, matches, error: t.clientCard.phoneExists });
            return;
          }
        } catch (e) {
          setPhoneLookup({ input: phone, matches: [], error: failure(e) });
          return;
        }
      }
      // Reconcile an uncertain save first: the client may now be booked by that request.
      if (preset?.waitlistId) {
        const list = await visitRequest(api.waitlist(salon.orgId, salon.locationId, preset.date));
        const entry = list.items.find(
          (item) => item.id === preset.waitlistId && item.date === preset.date,
        );
        if (!entry || !canBookEntry(displayedEntry(api, entry))) {
          setError(waitlistChanged[props.locale]);
          return;
        }
      }
      sending = true;
      const created = await visitRequest(
        api.createAppointment(salon.orgId, salon.locationId, body),
      );
      finish(created);
    } catch (e) {
      if (sending && (!(e instanceof ApiError) || e.status >= 500 || e.status < 300)) {
        setUncertain(submission);
      }
      if (refreshMismatchedAssignment(e)) return;
      const field = sending && !client && newClientErrorField(e);
      if (field) {
        setContactError(errorText(e, t));
        setProblem(field);
        return;
      }
      const kind = createProblem(e);
      if (kind === 'other' || kind === 'forbidden') {
        setError(kind === 'other' ? failure(e) : n.problem.forbidden);
      } else {
        setTimeError(n.problem[kind]);
      }
      if (!walkIn && (kind === 'taken' || kind === 'outsideHours' || kind === 'past')) {
        setStart('');
        setScheduleRevision((revision) => revision + 1);
        setTimesRevision((revision) => revision + 1);
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const clientIssue = clientFieldProblem(attempt, problem);
  const slotError =
    problem === 'time'
      ? outside && outsideTime
        ? parseTime(outsideTime)
          ? n.chooseOutside
          : n.badTime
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
  const heading = (
    <>
      <View style={styles.row}>
        <Button kind="link" label={n.back} disabled={busy} onPress={onBack} />
      </View>
      <Heading>{n.title}</Heading>
      <Text
        style={styles.section}
        onLayout={({ nativeEvent }) => setLargeText(nativeEvent.layout.height > 32)}
      >
        {n.service}
      </Text>
    </>
  );
  const serviceError = staffChanged && services ? t.services.conflict : undefined;
  const serviceErrorId = useId();
  if (!service) {
    return (
      <FlatList
        key="services"
        role="group"
        accessibilityLabel={n.service}
        aria-invalid={!!serviceError}
        aria-describedby={serviceError ? serviceErrorId : undefined}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View style={styles.choices}>{heading}</View>}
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
            <Text style={styles.muted}>{services ? n.noServices : t.loading}</Text>
          )
        }
        ListFooterComponent={
          serviceError ? <FieldError nativeID={serviceErrorId} message={serviceError} /> : undefined
        }
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={3}
        data={services ?? undefined}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <Option
            label={item.name}
            detail={`${item.durationMinutes} ${t.visit.minutes} · ${formatPrice(item.priceGrosze, salon.currency, props.locale)}`}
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
      <Text style={styles.section}>{n.staff}</Text>
    </>
  );

  if (!specialist && who.length) {
    return (
      <FlatList
        key="staff"
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View style={styles.choices}>{header}</View>}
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
  return (
    <VisitActionLayout
      scrollRef={scroll}
      contentStyle={styles.screen}
      action={
        specialist ? (
          <Button
            label={saveVisitLabel(n.save, service.priceGrosze, salon.currency, props.locale)}
            busy={busy}
            disabled={!!restoreClientId || (!walkIn && !times)}
            onPress={() => void save()}
          />
        ) : null
      }
      error={error ? <ErrorText>{error}</ErrorText> : null}
    >
      {header}
      {specialist ? (
        <Chosen
          disabled={busy}
          label={specialist.displayName}
          field={n.staff}
          change={who.length > 1 ? n.change : null}
          onChange={() => {
            setTimeError('');
            setStaffId('');
            setStart('');
          }}
        />
      ) : (
        <Text style={styles.muted}>{n.noStaff}</Text>
      )}
      {/* 3. Day and time */}
      {specialist ? (
        <>
          <View style={styles.panel}>
            {mayMark ? (
              <Check
                largeText={largeText}
                label={n.walkIn}
                checked={walkIn}
                disabled={busy}
                onPress={() => {
                  setTimeError('');
                  setWalkIn(!walkIn);
                  setStart('');
                  setPaid(false);
                }}
              />
            ) : null}
            {walkIn ? (
              <View style={styles.choices}>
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
                <Text style={styles.label}>{n.startTime}</Text>
                <FormField
                  editable={!busy}
                  submitAttempt={attempt}
                  error={problem === 'time' ? n.badTime : timeError || undefined}
                  accessibilityLabel={n.startTime}
                  value={walkInTime}
                  inputMode="numeric"
                  maxLength={5}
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
                  <PaymentMethodPicker
                    t={t}
                    value={paidWith}
                    disabled={busy}
                    onChange={setPaidWith}
                  />
                ) : null}
              </View>
            ) : (
              <>
                <Text style={styles.section}>{n.day}</Text>
                <View style={styles.row}>
                  <Button
                    kind="secondary"
                    label="‹"
                    a11yLabel={n.previousDay}
                    disabled={busy || date <= props.today}
                    onPress={() => {
                      setTimeError('');
                      setDate(addDays(date, -1));
                      setStart('');
                    }}
                  />
                  <Text style={styles.dayName}>{dayTitle(date, props.locale)}</Text>
                  <Button
                    kind="secondary"
                    label="›"
                    a11yLabel={n.nextDay}
                    disabled={busy}
                    onPress={() => {
                      setTimeError('');
                      setDate(addDays(date, 1));
                      setStart('');
                    }}
                  />
                </View>
                <Text style={styles.section}>{n.time}</Text>
                <ChoiceGroup
                  label={n.time}
                  error={outside && outsideTime ? undefined : slotError}
                  alertRef={slotAlert}
                >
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
                    <View style={styles.times}>
                      {times.map((s) => (
                        <Pressable
                          accessibilityLabel={s.label ?? s.time}
                          key={s.start}
                          disabled={busy}
                          accessibilityRole="button"
                          aria-pressed={start === s.start}
                          accessibilityState={{ selected: start === s.start }}
                          onPress={() => {
                            setProblem(null);
                            setTimeError('');
                            setStart(s.start);
                            requestAnimationFrame(() => revealPanel(clientPanel));
                          }}
                          style={[styles.time, start === s.start && styles.timeChosen]}
                        >
                          <Text
                            style={[styles.timeText, start === s.start && { color: colors.card }]}
                          >
                            {s.label ?? s.time}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {scheduleError ? (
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
                    <View style={styles.choices}>
                      <View style={styles.row}>
                        {outside.before ? (
                          <Button
                            kind="secondary"
                            selected={outsideTime === outside.before}
                            disabled={busy}
                            label={n.beforeWork}
                            onPress={() => chooseOutside(outside.before!)}
                          />
                        ) : null}
                        {outside.after ? (
                          <Button
                            kind="secondary"
                            selected={outsideTime === outside.after}
                            disabled={busy}
                            label={n.afterWork}
                            onPress={() => chooseOutside(outside.after!)}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.muted}>
                        {customStart ? parseTime(outsideTime) + ' · ' : ''}
                        {n.outsideWork}
                      </Text>
                      <Text style={styles.label}>{n.startTime}</Text>
                      <FormField
                        editable={!busy}
                        submitAttempt={attempt}
                        error={outsideTime ? slotError : undefined}
                        accessibilityLabel={n.outsideWork}
                        value={outsideTime}
                        inputMode="numeric"
                        maxLength={5}
                        onChangeText={chooseOutside}
                        style={styles.input}
                      />
                    </View>
                  ) : null}
                </ChoiceGroup>
              </>
            )}
          </View>

          {/* 4. Client */}
          <View ref={clientPanel} collapsable={false} style={styles.panel}>
            <Text style={styles.section}>{n.client}</Text>
            {client ? (
              <Chosen
                disabled={busy}
                label={client.phone ? `${client.name} · ${client.phone}` : client.name}
                change={n.changeClient}
                onChange={() => setClientId(null)}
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
                <Button kind="link" label={n.changeClient} onPress={() => setClientId(null)} />
              </View>
            ) : (
              <>
                {searchable ? (
                  <>
                    <Text style={styles.label}>{n.search}</Text>
                    <FormField
                      editable={!busy}
                      error={searchError || undefined}
                      accessibilityLabel={n.search}
                      value={search}
                      onChangeText={setSearch}
                      style={styles.input}
                    />
                    {searchError ? (
                      <Button
                        kind="secondary"
                        label={t.day.refresh}
                        onPress={() => setSearchRevision((r) => r + 1)}
                      />
                    ) : null}
                    {search.trim().length > 0 && search.trim().length < 2 ? (
                      <Text style={styles.muted}>{n.searchHint}</Text>
                    ) : null}
                    {found?.length === 0 ? <Text style={styles.muted}>{n.noResults}</Text> : null}
                    {found?.map((c) => (
                      <Option
                        key={c.id}
                        disabled={busy}
                        label={c.name}
                        detail={c.phone ?? c.email ?? undefined}
                        onPress={() => {
                          setProblem(null);
                          setChosenClient({ id: c.id, name: c.name, phone: c.phone });
                          setClientId(c.id);
                          setSearch('');
                        }}
                      />
                    ))}
                  </>
                ) : null}
                <View style={styles.clientFields}>
                  <Text style={styles.label}>{n.newClient}</Text>
                  {largeText && <Text style={styles.label}>{n.name}</Text>}
                  <FormField
                    editable={!busy}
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
                      if (problem === 'name' || problem === 'client') setProblem(null);
                    }}
                    style={styles.input}
                  />
                  {largeText && <Text style={styles.label}>{phoneLabel}</Text>}
                  <FormField
                    editable={!busy}
                    submitAttempt={attempt}
                    error={
                      clientIssue?.field === 'phone'
                        ? contactError || n.badPhone
                        : phoneFeedback?.error
                    }
                    accessibilityLabel={n.phone}
                    placeholder={largeText ? undefined : phoneLabel}
                    value={phone}
                    inputMode="tel"
                    maxLength={20}
                    onChangeText={(value) => {
                      setPhone(value);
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
                      detail={match.phone ?? undefined}
                      onPress={() => {
                        setProblem(null);
                        setChosenClient(match);
                        setClientId(match.id);
                        setPhoneLookup(null);
                      }}
                    />
                  ))}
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
                      setEmail(value);
                      if (problem === 'email') setProblem(null);
                    }}
                    style={styles.input}
                  />
                </View>
              </>
            )}
          </View>
          {largeText && <Text style={styles.label}>{n.note}</Text>}
          <FormField
            editable={!busy}
            accessibilityLabel={n.note}
            placeholder={largeText ? undefined : n.note}
            value={note}
            maxLength={500}
            multiline
            onChangeText={setNote}
            style={[styles.input, { minHeight: 64 }]}
          />
        </>
      ) : null}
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
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      accessibilityLabel={props.detail ? `${props.label} · ${props.detail}` : props.label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
    >
      <Text style={styles.optionText}>{props.label}</Text>
      {props.detail ? <Text style={styles.muted}>{props.detail}</Text> : null}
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
      <Text style={[styles.optionText, { flexShrink: 1 }]}>✓ {props.label}</Text>
      {props.change ? (
        <Button
          kind="link"
          label={props.change}
          disabled={props.disabled}
          a11yLabel={props.field ? `${props.change}: ${props.field}` : undefined}
          onPress={props.onChange}
        />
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

const styles = StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 10 },
  panel: { padding: 14, gap: 10, backgroundColor: colors.card, borderRadius: 16 },
  clientFields: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: {
    marginTop: 4,
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted },
  muted: { color: colors.muted, fontSize: 15 },
  dayName: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  option: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 2,
  },
  chosen: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderColor: colors.accent,
  },
  optionText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  choices: { gap: 10 },
  invalidChoices: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 8 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    maxWidth: '100%',
    minWidth: 72,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  timeChosen: { backgroundColor: colors.ink, borderColor: colors.ink },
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
    borderColor: colors.ink,
    borderRadius: 6,
    textAlign: 'center',
    lineHeight: 20,
    color: colors.card,
    fontWeight: '700',
  },
  largeBox: { minWidth: 40, minHeight: 40, lineHeight: 36 },
  boxOn: { backgroundColor: colors.ink },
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
});
