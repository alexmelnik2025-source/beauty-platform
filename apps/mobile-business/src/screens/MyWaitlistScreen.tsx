import { clockText } from '../american';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale } from '../api';
import { dayLabel, isScheduleDate, shortDay } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { canTake, timesForClient, type WaitingClient } from '../myWaitlist';
import { screenRead } from '../network';
import { freeTimes } from '../newVisit';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { readMyWaitlist } from '../waitingCount';
import { waitlistWords } from '../waitlistWords';
import { withNetworkTimeout } from './HistoryScreen';
import { WaitlistContacts } from './WaitlistSection';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function validWindow(client: WaitingClient): boolean {
  const { windowFrom, windowTo } = client;
  // All-day entries may omit both bounds. Never widen a one-sided window.
  return (
    (windowFrom == null && windowTo == null) ||
    (typeof windowFrom === 'string' &&
      typeof windowTo === 'string' &&
      clockTime.test(windowFrom) &&
      (windowTo === '24:00' || clockTime.test(windowTo)) &&
      windowFrom < windowTo)
  );
}

interface Props {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  staffId: string;
  /** The right to add visits to one's own calendar; without it the list is only shown. */
  canBook: boolean;
  onBooked: () => void;
  onBack: () => void;
}

/**
 * «Ждут места ко мне»: clients waiting for this specialist, or for anyone they can serve. The
 * specialist picks one of their own free times and the client is booked, as the owner does it.
 */
export function MyWaitlistScreen(props: Props) {
  const { salon, staffId } = props;
  // Never reuse client cards or a pending selection across calendars.
  return <MyWaitlist key={JSON.stringify([salon.orgId, salon.locationId, staffId])} {...props} />;
}

function MyWaitlist(props: Props) {
  const { api, t, locale, salon, timeZone, onBack } = props;
  const s = t.mySpace;
  const words = waitlistWords(t);
  const [clients, setClients] = useState<WaitingClient[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    const controller = screenRead(reload);
    const { signal } = controller;
    setError('');
    withNetworkTimeout(readMyWaitlist(api, salon, signal), signal).then(
      (list) => {
        if (signal.aborted) return;
        setClients(list.items);
      },
      (cause: unknown) => {
        if (signal.aborted) return;
        // Rights may have been taken away: the old list must not stay on the screen.
        if (cause instanceof ApiError && cause.status < 500) setClients(null);
        setError(errorText(cause, t) || t.error.network);
      },
    );
    return () => controller.abort();
  }, [api, salon, t, attempt, reload]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.start}>
        <Button kind="link" label={`‹ ${t.navigation.more}`} onPress={onBack} />
      </View>
      <Heading>{s.myWaitlist}</Heading>
      {info ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={reload} />
        </>
      ) : null}
      {clients?.length === 0 ? (
        <Text role="status" style={styles.muted}>
          {s.nobodyWaits}
        </Text>
      ) : null}
      {!clients && !error ? <LoadingCards label={t.loading} /> : null}
      {clients?.map((client) => {
        const dateValid = isScheduleDate(client.date);
        const windowValid = validWindow(client);
        const invalid = !dateValid || !windowValid;
        return (
          <Card key={client.id}>
            <View style={styles.head}>
              <Text style={styles.name}>{client.firstName}</Text>
              <Text style={styles.tag}>{client.anyStaff ? s.anyone : s.onlyMe}</Text>
            </View>
            <Text style={styles.text}>{client.serviceName}</Text>
            {dateValid || windowValid ? (
              <Text style={styles.text}>
                {dateValid ? dayLabel(client.date, locale) : ''}
                {dateValid && windowValid ? ' · ' : ''}
                {windowValid
                  ? client.windowFrom && client.windowTo
                    ? clockText(`${client.windowFrom}–${client.windowTo}`)
                    : words.allDay
                  : ''}
              </Text>
            ) : null}
            {!dateValid ? <ErrorText>{words.invalidDate}</ErrorText> : null}
            {!windowValid ? <ErrorText>{words.invalidWindow}</ErrorText> : null}
            {invalid && !error ? (
              <Button kind="secondary" label={t.retry} disabled={busy} onPress={reload} />
            ) : null}
            <Text style={styles.muted}>
              {fill(s.since, { date: shortDay(client.createdAt, timeZone, locale) })}
            </Text>
            <WaitlistContacts phone={client.phone} email={client.email} w={t.waitlist} />
            {client.status === 'offered' ? (
              <Text style={styles.note}>{s.offered}</Text>
            ) : invalid || !props.canBook ? null : !canTake(client) ? (
              <Text style={styles.note}>{s.needsPhone}</Text>
            ) : chosen === client.id ? (
              <TakeClient
                {...props}
                client={client}
                busy={busy}
                setBusy={setBusy}
                onClose={() => setChosen(null)}
                onDone={(message, booked) => {
                  setChosen(null);
                  setInfo(message);
                  // At once, so the client cannot be taken again while the list is read.
                  setClients((list) => list && list.filter((item) => item.id !== client.id));
                  reload();
                  if (booked) props.onBooked();
                }}
              />
            ) : (
              <View style={styles.action}>
                <Button
                  kind="secondary"
                  label={s.pick}
                  disabled={busy}
                  a11yLabel={fill(s.pickFor, { name: client.firstName })}
                  onPress={() => {
                    setInfo('');
                    setChosen(client.id);
                  }}
                />
              </View>
            )}
          </Card>
        );
      })}
    </ScrollView>
  );
}

/** The specialist's free times for the client's service, day and hours, and the booking itself. */
function TakeClient({
  api,
  t,
  locale,
  salon,
  staffId,
  client,
  busy,
  setBusy,
  onClose,
  onDone,
}: Props & {
  client: WaitingClient;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onClose: () => void;
  onDone: (message: string, booked: boolean) => void;
}) {
  const s = t.mySpace;
  const [times, setTimes] = useState<ReturnType<typeof freeTimes> | null>(null);
  const [start, setStart] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const saving = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const { serviceId, date, windowFrom, windowTo } = client;

  useEffect(() => {
    const controller = screenRead(() => setAttempt((n) => n + 1));
    const { signal } = controller;
    setTimes(null);
    setStart('');
    withNetworkTimeout(
      api.availability(salon.orgId, salon.locationId, { serviceId, staffId, date }),
      signal,
    ).then(
      (free) => {
        if (signal.aborted) return;
        if (
          !Array.isArray(free?.slots) ||
          !Number.isInteger(free.durationMinutes) ||
          free.durationMinutes <= 0
        ) {
          setError(t.error.network);
          return;
        }
        setTimes(
          timesForClient(
            freeTimes(free, staffId, date),
            { windowFrom, windowTo },
            free.durationMinutes,
          ),
        );
      },
      (cause: unknown) => !signal.aborted && setError(errorText(cause, t) || t.error.network),
    );
    return () => controller.abort();
  }, [api, salon, serviceId, staffId, date, windowFrom, windowTo, t, attempt]);

  const again = () => {
    setError('');
    setAttempt((n) => n + 1);
  };
  const selected = times?.find((slot) => slot.start === start);
  const time = selected && (selected.label ?? clockText(selected.time));

  async function book() {
    if (!time || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await withNetworkTimeout(
        api.createAppointment(salon.orgId, salon.locationId, {
          serviceId,
          staffId,
          start,
          waitlistEntryId: client.id,
        }),
      );
      if (open.current)
        onDone(
          fill(s.booked, { name: client.firstName, date: dayLabel(date, locale), time }),
          true,
        );
    } catch (cause) {
      if (!open.current) return;
      // Taken, removed, or booked by this very request before its answer was lost.
      if (cause instanceof ApiError && (cause.code === 'WAITLIST_CHANGED' || cause.status === 404))
        return onDone(s.changed, true);
      setError(errorText(cause, t) || t.error.network);
      if (cause instanceof ApiError && cause.status < 500) setAttempt((n) => n + 1);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.take}>
      {times?.length ? (
        <View role="group" accessibilityLabel={s.pick} style={styles.times}>
          {times.map((slot) => (
            <Pressable
              key={slot.start}
              accessibilityRole="button"
              accessibilityLabel={slot.label ?? clockText(slot.time)}
              accessibilityState={{ selected: slot.start === start }}
              disabled={busy}
              onPress={() => setStart(slot.start)}
              style={[styles.time, slot.start === start && styles.timeOn]}
            >
              <Text style={[styles.timeText, slot.start === start && styles.timeTextOn]}>
                {slot.label ?? clockText(slot.time)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : times ? (
        <Text role="status" style={styles.muted}>
          {s.noTimes}
        </Text>
      ) : error ? null : (
        <Text style={styles.muted}>{t.loading}</Text>
      )}
      <ErrorText>{error}</ErrorText>
      {error && !times ? <Button kind="secondary" label={t.retry} onPress={again} /> : null}
      {time ? (
        <>
          <Text style={styles.muted}>{s.bookHint}</Text>
          <Button label={fill(s.book, { time })} busy={busy} onPress={book} />
        </>
      ) : null}
      <Button kind="link" label={s.close} disabled={busy} onPress={onClose} />
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12 },
  start: { flexDirection: 'row' },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, maxWidth: '100%', fontSize: 17, fontWeight: '700', color: colors.ink },
  tag: {
    maxWidth: '100%',
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: colors.soft,
  },
  text: { fontSize: 15, color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
  note: { marginTop: 6, fontSize: 15, color: colors.muted },
  info: { fontSize: 15, color: colors.success },
  action: { marginTop: 8 },
  take: { marginTop: 8, gap: 10 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    maxWidth: '100%',
    minHeight: 44,
    minWidth: 72,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  timeOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  timeText: { fontSize: 16, color: colors.ink },
  timeTextOn: { color: colors.onAccent },
}));
