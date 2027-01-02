import { KeyboardSafe } from '../KeyboardSafe';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { Keyboard, Platform, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { ApiError, type ClientApi, type Locale, type PublicLocation } from '../api';
import { waitlistWords } from './waitlistWords';
import { errorText, formFailure, isNetworkError, validationField } from '../errors';
import { FieldGroup, FormFeedback } from '../FormFeedback';
import { dayChip, formatDay, parseInstant } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, FieldInput, Pressable, switchTouchTarget } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { savedWaitlistState, type JoinedState } from '../waitlist';
import { clockText } from '../us';
import { switchPaint, themedStyles, useBranded, useColors } from '../theme';

/** The waiting list's words for the API's refusals (task 50 rules). */
function waitlistErrorText(error: unknown, t: Dictionary): string {
  if (error instanceof ApiError && error.code === 'WAITLIST_LIMIT') return t.waitlist.tooMany;
  return errorText(error, t);
}

function minutes(time: string) {
  const [hours, mins] = time.split(':').map(Number);
  return Number(hours) * 60 + Number(mins);
}

const times = Array.from(
  { length: 49 },
  (_, i) => String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'),
);

const startTimes = times.slice(0, -1);
const endTimes = times.slice(1);

const TimeChoice = memo(function TimeChoice(props: {
  label: string;
  value: string;
  /** How the salon's country writes a time; `change` still gets "HH:MM". */
  show: (time: string) => string;
  options: string[];
  disabled: boolean;
  error?: string;
  controlRef?: React.Ref<ComponentRef<typeof View>>;
  change: (time: string) => void;
  clearFeedback: () => void;
}) {
  const styles = useBranded(sheet);
  const [open, setOpen] = useState(false);
  const errorId = useId();
  return (
    <FieldGroup error={props.error} errorId={errorId}>
      <Pressable
        ref={props.controlRef}
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityHint={props.error}
        accessibilityValue={{ text: props.show(props.value) }}
        accessibilityState={{ expanded: open, disabled: props.disabled }}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? errorId : undefined}
        disabled={props.disabled}
        style={styles.day}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
      >
        <Text style={{ color: colors.plain }}>
          {props.label} · {props.show(props.value)}
        </Text>
      </Pressable>
      {open && (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          horizontal
          contentContainerStyle={styles.days}
        >
          {props.options.map((time) => (
            <Pressable
              key={time}
              accessibilityRole="button"
              accessibilityLabel={props.label + ' ' + props.show(time)}
              aria-pressed={props.value === time}
              accessibilityState={{ selected: props.value === time, disabled: props.disabled }}
              style={styles.day}
              disabled={props.disabled}
              onPress={() => {
                props.change(time);
                props.clearFeedback();
                setOpen(false);
              }}
            >
              <Text style={{ color: colors.plain }}>{props.show(time)}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </FieldGroup>
  );
});

export function WaitlistPanel(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  salon: PublicLocation;
  serviceId: string;
  /** undefined = any specialist. */
  staffId?: string;
  days: ReadonlyMap<string, { durationMinutes: number; slots: { time: string }[] }>;
  duration: number;
  signedIn: boolean;
  /** Opened at once, for exactly this time ("HH:MM"–"HH:MM"). */
  window?: { from: string; to: string };
}) {
  const styles = useBranded(sheet);
  const palette = useColors();
  const { api, t, locale, salon } = props;
  const w = t.waitlist;
  const clock = useCallback(
    (time: string) => clockText(time, locale, salon.timezone),
    [locale, salon.timezone],
  );
  const [open, setOpen] = useState(!!props.window);
  const [name, setName] = useState('');
  const words = waitlistWords[locale];
  const [limited, setLimited] = useState(!!props.window);
  const [from, setFrom] = useState(props.window?.from ?? '12:00');
  const [to, setTo] = useState(props.window?.to ?? '19:00');
  const [windowError, setWindowError] = useState<'windowFrom' | 'windowTo'>();
  const fromInput = useRef<ComponentRef<typeof View>>(null);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const toInput = useRef<ComponentRef<typeof View>>(null);
  function focusWindow(field: 'windowFrom' | 'windowTo') {
    Keyboard.dismiss();
    (field === 'windowFrom' ? fromInput : toInput).current?.focus();
  }
  const focusIssue = useRef<'windowFrom' | 'windowTo' | 'name' | null>(null);
  const submitting = useRef<symbol | null>(null);
  const pendingReads = useRef(new Map<string, { windowKey: string; confirmed: boolean }>());
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (busy === null && focusIssue.current) {
      if (focusIssue.current === 'name') nameInput.current?.focus();
      else focusWindow(focusIssue.current);
      focusIssue.current = null;
    }
  }, [busy]);
  const [nameError, setNameError] = useState(false);
  const [joinedDates, setJoinedDates] = useState<
    Record<string, { windowKey: string; state: JoinedState }>
  >({});
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ date: string; cause: unknown } | null>(null);
  const [dateError, setDateError] = useState<{
    date: string;
    key: 'badDay' | 'slotsAvailable';
  } | null>(null);
  useEffect(() => {
    setBusy(null);
    setJoinedDates((dates) => (Object.keys(dates).length ? {} : dates));
    setLastDate(null);
    setFailure(null);
    setDateError(null);
    return () => {
      submitting.current = null;
      pendingReads.current.clear();
    };
  }, [api, salon.slug, props.serviceId, props.staffId, props.signedIn]);
  const dateErrorId = useId();

  const days = useMemo(
    () =>
      !open || !props.signedIn
        ? []
        : Array.from(props.days)
            .filter(
              ([date, day]) =>
                Number.isFinite(parseInstant(date + 'T00:00:00Z')) &&
                Array.isArray(day?.slots) &&
                !day.slots.some(
                  (slot) =>
                    typeof slot?.time !== 'string' ||
                    !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time) ||
                    !limited ||
                    (slot.time >= from &&
                      minutes(slot.time) + (day.durationMinutes ?? props.duration) <= minutes(to)),
                ),
            )
            .map(([date]) => date)
            .sort()
            .map((date) => ({
              date,
              chip: dayChip(date, locale),
              label: formatDay(date, locale, salon.timezone),
            })),
    [open, props.signedIn, props.days, props.duration, limited, from, to, locale, salon.timezone],
  );
  const windowKey = limited ? from + '/' + to : 'all';
  const clearWindowFeedback = useCallback(() => {
    setWindowError(undefined);
    setFailure(null);
    setDateError(null);
    setLastDate(null);
  }, []);

  if (!open)
    return <Button expanded={false} kind="link" label={w.open} onPress={() => setOpen(true)} />;
  if (!props.signedIn)
    return (
      <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
        {w.signInFirst}
      </Text>
    );

  const join = async (date: string) => {
    if (submitting.current) return;
    setFailure(null);
    setDateError(null);
    setNameError(false);
    setWindowError(undefined);
    if (!pendingReads.current.has(date) && joinedDates[date]?.windowKey === windowKey) {
      setLastDate(date);
      return;
    }
    setLastDate(null);
    if (!name.trim()) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    if (limited && minutes(to) - minutes(from) < 30) {
      setWindowError('windowTo');
      focusWindow('windowTo');
      return;
    }
    const request = Symbol();
    submitting.current = request;
    setBusy(date);
    let writing = false;
    try {
      let state: JoinedState = 'waiting';
      const pending = pendingReads.current.get(date);
      let confirmed = pending?.windowKey === windowKey && pending.confirmed;
      // A lost response may hide a successful join. Check the exact window before retrying.
      if (pending?.windowKey === windowKey && !confirmed) {
        const { items } = await withNetworkTimeout(api.waitlist());
        if (submitting.current !== request) return;
        const sameDay = items.filter(
          (entry) =>
            entry?.salon?.slug === salon.slug &&
            entry.serviceId === props.serviceId &&
            entry.staffId === (props.staffId ?? null) &&
            entry.date === date,
        );
        // A previous notification can coexist with a newer active request for other hours.
        const active = sameDay.filter(
          (entry) => entry.status === 'waiting' || entry.status === 'offered',
        );
        const candidates = active.length
          ? active
          : sameDay.filter((entry) => entry.status === 'notified');
        const matches = candidates.filter(
          (entry) =>
            (entry.windowFrom ?? null) === (limited ? from : null) &&
            (entry.windowTo ?? null) === (limited ? to : null),
        );
        if (matches.length) {
          state = savedWaitlistState(matches, salon.slug, props.serviceId, props.staffId, date);
          confirmed = true;
        } else if (
          items.some(
            (entry) => !entry?.salon?.slug || !entry.serviceId || !entry.date || !entry.status,
          )
        ) {
          // Incomplete rows cannot rule out a successful write. Retry the read only.
          throw new TypeError('Incomplete waitlist');
        }
        pendingReads.current.delete(date);
      }
      if (!confirmed) {
        writing = true;
        const result = await withNetworkTimeout(
          api.joinWaitlist(salon.slug, {
            serviceId: props.serviceId,
            ...(props.staffId ? { staffId: props.staffId } : {}),
            date,
            name: name.trim(),
            locale,
            ...(limited ? { windowFrom: from, windowTo: to } : {}),
          }),
        );
        if (submitting.current !== request) return;
        // An ambiguous response needs the same read-before-retry as a lost response.
        if (
          !result ||
          typeof result !== 'object' ||
          Array.isArray(result) ||
          (result.alreadyWaiting !== undefined && typeof result.alreadyWaiting !== 'boolean') ||
          (result.date !== undefined && result.date !== date) ||
          (result.status !== undefined && result.status !== 'waiting')
        ) {
          throw new TypeError('Invalid waitlist confirmation');
        }
        writing = false;
        if (result.alreadyWaiting) pendingReads.current.set(date, { windowKey, confirmed: true });
        else pendingReads.current.delete(date);
      }
      // An offer can arrive during a repeat join. Retry only the status read if it fails.
      if (pendingReads.current.get(date)?.confirmed) {
        const { items } = await withNetworkTimeout(api.waitlist());
        if (submitting.current !== request) return;
        state = savedWaitlistState(items, salon.slug, props.serviceId, props.staffId, date);
        pendingReads.current.delete(date);
      }
      setJoinedDates((dates) => ({ ...dates, [date]: { windowKey, state } }));
      setLastDate(date);
    } catch (e) {
      if (submitting.current !== request) return;
      if (writing && isNetworkError(e))
        pendingReads.current.set(date, { windowKey, confirmed: false });
      // A replacement may already have overwritten the previously selected hours.
      if (pendingReads.current.has(date) && joinedDates[date]) {
        setJoinedDates((dates) => {
          const next = { ...dates };
          delete next[date];
          return next;
        });
      }
      const field = validationField(e, ['name', 'windowFrom', 'windowTo', 'date']);
      if (field === 'name') {
        focusIssue.current = field;
        setNameError(true);
      } else if (field === 'windowFrom' || field === 'windowTo') {
        setWindowError(field);
        focusIssue.current = field;
      } else if (
        field === 'date' ||
        (e instanceof ApiError && ['WAITLIST_DATE', 'SLOTS_AVAILABLE'].includes(e.code ?? ''))
      ) {
        setDateError({
          date,
          key: e instanceof ApiError && e.code === 'SLOTS_AVAILABLE' ? 'slotsAvailable' : 'badDay',
        });
      } else setFailure({ cause: e, date });
    } finally {
      if (submitting.current === request) {
        submitting.current = null;
        setBusy(null);
      }
    }
  };

  return (
    <View role="region" accessibilityLabel={w.title} style={styles.panel}>
      <Text role="heading" aria-level={3} style={styles.title}>
        {w.title}
      </Text>
      <Text style={styles.muted}>{words.lead}</Text>
      <View style={styles.windowRow}>
        <Text aria-hidden style={[styles.muted, styles.windowLabel]}>
          {words.toggle}
        </Text>
        <Switch
          style={switchTouchTarget}
          {...switchPaint(palette, limited)}
          accessibilityLabel={words.toggle}
          disabled={busy !== null}
          value={limited}
          onValueChange={(value) => {
            setLimited(value);
            clearWindowFeedback();
          }}
        />
      </View>
      {limited && (
        <>
          <TimeChoice
            label={words.from}
            value={from}
            show={clock}
            controlRef={fromInput}
            error={windowError === 'windowFrom' ? words.invalid : undefined}
            disabled={busy !== null}
            options={startTimes}
            change={setFrom}
            clearFeedback={clearWindowFeedback}
          />
          <TimeChoice
            label={words.to}
            value={to}
            show={clock}
            disabled={busy !== null}
            controlRef={toInput}
            options={endTimes}
            error={windowError === 'windowTo' ? words.invalid : undefined}
            change={setTo}
            clearFeedback={clearWindowFeedback}
          />
        </>
      )}
      {days.length === 0 ? (
        <Text role="status" style={styles.muted}>
          {w.noFullDays}
        </Text>
      ) : (
        <KeyboardSafe embedded style={{ gap: 8 }}>
          <FieldInput
            {...{ ref: nameInput }}
            autoFocus={
              Platform.OS === 'web' &&
              typeof navigator !== 'undefined' &&
              navigator.maxTouchPoints === 0
            }
            placeholderTextColor={colors.muted}
            error={nameError ? w.nameNeeded : undefined}
            accessibilityLabel={t.book.name}
            placeholder={t.book.name}
            editable={busy === null}
            value={name}
            onChangeText={(value) => {
              setName(value);
              setFailure(null);
              setNameError(false);
            }}
            maxLength={100}
            autoComplete="name"
            style={styles.input}
          />
          <FieldGroup error={dateError ? w[dateError.key] : undefined} errorId={dateErrorId}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.days}
            >
              {days.map(({ date, chip, label }) => {
                const on = joinedDates[date]?.windowKey === windowKey;
                const error = dateError?.date === date ? w[dateError.key] : undefined;
                return (
                  <Pressable
                    key={date}
                    accessibilityRole="button"
                    accessibilityLabel={`${w.wait}: ${label}`}
                    accessibilityHint={error}
                    aria-describedby={error ? dateErrorId : undefined}
                    aria-invalid={Boolean(error)}
                    aria-pressed={on}
                    accessibilityState={{
                      selected: on,
                      disabled: busy !== null,
                      busy: busy === date,
                    }}
                    disabled={busy !== null}
                    onPress={() => void join(date)}
                    style={[
                      styles.day,
                      on && styles.dayOn,
                      error && styles.invalidDay,
                      busy === date && { opacity: 0.6 },
                    ]}
                  >
                    <Text style={[styles.week, on && styles.onText]}>{chip.weekday}</Text>
                    <Text style={[styles.number, on && styles.onText]}>{chip.day}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </FieldGroup>
        </KeyboardSafe>
      )}
      {lastDate ? (
        <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.ok}>
          {joinedDates[lastDate]?.state === 'notified'
            ? w.notified
            : fill(w.joined, {
                day: formatDay(lastDate, locale, salon.timezone),
              })}
        </Text>
      ) : null}
      <FormFeedback
        failure={
          failure &&
          formFailure(
            failure.cause,
            t,
            () => void join(failure.date),
            waitlistErrorText(failure.cause, t),
          )
        }
        retryLabel={t.retry}
        busy={busy !== null}
      />
    </View>
  );
}

const sheet = themedStyles(() => ({
  windowRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  windowLabel: { flexGrow: 1, flexBasis: 140 },
  panel: {
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 12,
    marginTop: 4,
  },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  ok: { color: colors.success, fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.ink,
  },
  days: { gap: 8, paddingVertical: 2 },
  day: {
    minWidth: 52,
    minHeight: 44,
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    backgroundColor: colors.card,
    alignItems: 'center',
  },
  invalidDay: { borderColor: colors.danger },
  dayOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge, borderStyle: 'solid' },
  week: { color: colors.muted, fontSize: 12, textTransform: 'capitalize' },
  number: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  onText: { color: colors.onAccent },
}));
