import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  newRequestKey,
  todayIn,
  type BookedVisit,
  type ClientApi,
  type Locale,
  type Slot,
} from '../api';
import { errorText, isNetworkError, type FormFailure } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { dayChip, formatDay, parseInstant, slotsByDay } from '../format';
import { fill, type Dictionary } from '../i18n';
import { invalidateProductLists } from '../shop';
import { Button, Chip, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { useLargeText } from './useLargeText';
import { clockText } from '../us';
import { themedStyles, useTheme } from '../theme';

/** Preserve the confirmed action and its key when the server may still apply it. */
export function visitChangeRetry(cause: unknown): 'pending' | 'network' | null {
  if (cause instanceof ApiError && cause.code === 'REQUEST_IN_PROGRESS') return 'pending';
  if (isNetworkError(cause) || (cause instanceof Error && cause.name === 'AbortError')) {
    return 'network';
  }
  return null;
}

/** Reading and changing one visit: signed in, or by the link of a visit booked just now. */
export type VisitChangeApi<T extends BookedVisit> = {
  appointment: (id: string) => Promise<T>;
  cancel: (id: string, key: string) => Promise<T>;
  reschedule: (id: string, start: string, key: string) => Promise<T>;
};

/**
 * Changing the time and cancelling, shared by the visit and the last booking screen. Both ask
 * first; the old time holds until the server confirms the new one.
 */
export function useVisitChanges<T extends BookedVisit>(options: {
  /** The app's client: free times and the product lists kept for it. */
  client: ClientApi;
  api: VisitChangeApi<T>;
  visit: T;
  t: Dictionary;
  onVisit: (visit: T) => void;
  /** The answer was lost: the change may still reach the server. */
  onUncertain?: () => void;
  /** True = the session is over and the screen is already closing. */
  sessionEnded?: () => boolean;
  refresh: () => Promise<void>;
}) {
  const { client, api, visit, t, onVisit } = options;
  const [asking, setAsking] = useState(false);
  const changing = useRef(false);
  const [changeFailure, setChangeFailure] = useState<ReturnType<typeof visitChangeRetry>>(null);
  const [moveError, setMoveError] = useState('');
  const [lateAction, setLateAction] = useState<'cancel' | 'move' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormFailure | null>(null);
  const [done, setDone] = useState('');
  /** "Change time": the specialist's free times (null while loading), the day and the time picked. */
  const [moving, setMoving] = useState(false);
  const loadingSlots = useRef(false);
  const [slotFailure, setSlotFailure] = useState<FormFailure | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [pickedDay, setPickedDay] = useState('');
  const [pending, setPending] = useState<Slot | null>(null);
  // One key per "Yes": a second tap or a retry after a lost answer cancels once.
  const cancelKey = useRef<string | null>(null);
  const moveKey = useRef<{ start: string; key: string } | null>(null);
  const unanswered = useRef(false);

  // Free times of the same specialist, from today in the salon's time zone.
  async function loadSlots(): Promise<void> {
    if (loadingSlots.current) return;
    loadingSlots.current = true;
    setSlotFailure(null);
    setSlots(null);
    setPending(null);
    const retry = () => void loadSlots();
    try {
      if (!visit.timezone?.trim()) {
        setSlots([]);
        setSlotFailure({ message: t.error.generic, retry });
        return;
      }
      const res = await withNetworkTimeout(client.freeTimes(visit, todayIn(visit.timezone)));
      if (!Array.isArray(res?.slots)) {
        setSlots([]);
        setSlotFailure({ message: t.error.generic, retry });
        return;
      }
      setSlots(res.slots);
    } catch (e) {
      setSlots([]);
      setSlotFailure({
        message: errorText(e, t),
        retry: visitChangeRetry(e) === 'network' ? retry : undefined,
      });
    } finally {
      loadingSlots.current = false;
    }
  }

  function startMoving() {
    setChangeFailure(null);
    setMoveError('');
    setMoving(true);
    setAsking(false);
    setError(null);
    setDone('');
    void loadSlots();
  }

  function stopMoving() {
    setMoving(false);
    setPending(null);
  }

  function askCancel() {
    setChangeFailure(null);
    setAsking(true);
  }

  // A partial response can still mean the server applied the change.
  function checkVisit(result: T) {
    if (
      !result ||
      result.id !== visit.id ||
      !result.status ||
      !result.date ||
      !result.time ||
      !result.timezone ||
      !Number.isFinite(parseInstant(result.start)) ||
      typeof result.canChange !== 'boolean' ||
      !result.staff?.id ||
      (visit.service && !result.service?.id) ||
      (visit.salon && !result.salon?.slug)
    ) {
      throw new TypeError('Incomplete visit response');
    }
    return result;
  }

  /** The visit as the server has it now, when it already carries the change. */
  async function landed(applied: (visit: T) => boolean) {
    const fresh = checkVisit(await withNetworkTimeout(api.appointment(visit.id)));
    unanswered.current = false;
    return applied(fresh) ? fresh : null;
  }

  async function write(request: () => Promise<T>, applied: (visit: T) => boolean) {
    if (unanswered.current) {
      const fresh = await landed(applied);
      if (fresh) return fresh;
    }
    try {
      const result = checkVisit(await withNetworkTimeout(request()));
      if (!applied(result)) throw new TypeError('Unconfirmed visit change');
      return result;
    } catch (e) {
      if (visitChangeRetry(e) !== 'network') throw e;
      unanswered.current = true;
      setChangeFailure('network');
      const fresh = await landed(applied).catch(() => null);
      if (!fresh) throw e;
      setChangeFailure(null);
      return fresh;
    }
  }

  function handleChangeFailure(e: unknown, action: 'cancel' | 'move') {
    const retry = visitChangeRetry(e);
    if (retry) {
      if (action === 'cancel') invalidateProductLists(client);
      options.onUncertain?.();
      setChangeFailure(retry);
      return true;
    }
    if (e instanceof ApiError && e.code === 'TOO_LATE_TO_CHANGE') {
      onVisit({ ...visit, canChange: false });
      setLateAction(action);
      setMoving(false);
      setAsking(false);
      setPending(null);
      return true;
    }
    return false;
  }

  async function move(slot: Slot) {
    if (changing.current || busy) return;
    changing.current = true;
    setChangeFailure(null);
    setBusy(true);
    setError(null);
    try {
      if (moveKey.current?.start !== slot.start) {
        moveKey.current = { start: slot.start, key: newRequestKey() };
      }
      const { key } = moveKey.current;
      const moved = await write(
        () => api.reschedule(visit.id, slot.start, key),
        (fresh) => Date.parse(fresh.start) === Date.parse(slot.start),
      );
      onVisit(moved);
      moveKey.current = null;
      stopMoving();
      setDone(t.visit.moved);
    } catch (e) {
      if (options.sessionEnded?.()) return;
      if (handleChangeFailure(e, 'move')) return;
      setPending(null);
      setMoveError(errorText(e, t));
      moveKey.current = null;
      // Someone took the time meanwhile: show what is free now.
      await loadSlots();
    } finally {
      changing.current = false;
      setBusy(false);
    }
  }

  async function cancel() {
    if (changing.current || busy) return;
    changing.current = true;
    setChangeFailure(null);
    setBusy(true);
    setError(null);
    try {
      const key = (cancelKey.current ??= newRequestKey());
      const cancelled = await write(
        () => api.cancel(visit.id, key),
        (fresh) => fresh.status === 'cancelled',
      );
      invalidateProductLists(client);
      onVisit(cancelled);
      setAsking(false);
      setDone(t.visit.cancelled);
    } catch (e) {
      if (options.sessionEnded?.()) return;
      if (handleChangeFailure(e, 'cancel')) return;
      setAsking(false);
      setError({ message: errorText(e, t) });
      cancelKey.current = null;
      await options.refresh();
    } finally {
      changing.current = false;
      setBusy(false);
    }
  }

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

  return {
    /** Set before React renders the disabled buttons: one change of the visit at a time. */
    changing,
    busy,
    setBusy,
    error,
    setError,
    done,
    setDone,
    lateAction,
    changeFailure,
    moving,
    setMoving,
    startMoving,
    stopMoving,
    move,
    moveError,
    slots,
    slotFailure,
    pickedDay,
    selectDay,
    pending,
    selectSlot,
    clearSlot: () => setPending(null),
    asking,
    askCancel,
    keepVisit: () => setAsking(false),
    cancel,
  };
}

type PanelProps = {
  changes: ReturnType<typeof useVisitChanges>;
  visit: BookedVisit;
  t: Dictionary;
  locale: Locale;
};

/** The specialist's free times and the question before the visit is moved. */
export function MoveVisit({ changes, visit, t, locale }: PanelProps) {
  const large = useLargeText();
  const mutedStyle = [styles.muted, large && { lineHeight: undefined }];
  const v = t.visit;
  const { slots, slotFailure, moveError, pending, busy, move } = changes;
  const days = useMemo(
    () =>
      slotsByDay(slots ?? [], { start: visit.start }).map((d) => ({
        ...d,
        chip: dayChip(d.date, locale),
        label: formatDay(d.date, locale, visit.timezone),
      })),
    [slots, visit.start, visit.timezone, locale],
  );
  const activeDay = days.find((d) => d.date === changes.pickedDay) ?? days[0];
  const dayButtons = days.map((d) => (
    <MoveDay key={d.date} d={d} on={d === activeDay} busy={busy} select={changes.selectDay} />
  ));
  return (
    <View role="region" aria-label={v.moveTitle} style={styles.move}>
      <Text role="heading" aria-level={2} style={styles.moveTitle}>
        {v.moveTitle}
      </Text>
      <Text style={mutedStyle}>
        {fill(v.moveLead, { staff: visit.staff?.displayName?.trim() || '—' })}
      </Text>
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
          {large ? (
            <View style={[styles.days, styles.options]}>{dayButtons}</View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.days}
            >
              {dayButtons}
            </ScrollView>
          )}
          <View style={styles.options}>
            {(activeDay?.slots ?? []).map((slot) => (
              <MoveTime
                key={slot.start}
                slot={slot}
                time={clockText(slot.time, locale, visit.timezone)}
                pressed={pending?.start === slot.start}
                busy={busy}
                select={changes.selectSlot}
              />
            ))}
          </View>
        </>
      )}
      {pending ? (
        <Question
          label={v.move}
          text={fill(v.moveAsk, {
            day: formatDay(pending.date, locale, visit.timezone),
            time: clockText(pending.time, locale, visit.timezone),
          })}
          no={v.moveNo}
          yes={v.moveYes}
          style={styles.askMove}
          changes={changes}
          t={t}
          onNo={changes.clearSlot}
          onYes={() => void move(pending)}
        />
      ) : null}
      <Button kind="link" label={v.moveClose} disabled={busy} onPress={changes.stopMoving} />
    </View>
  );
}

/** "Cancel the visit?" — nothing happens before "Yes". */
export function CancelVisit({ changes, visit, t, locale }: PanelProps) {
  const v = t.visit;
  return (
    <Question
      label={v.cancel}
      text={fill(v.cancelAsk, {
        day: formatDay(visit.date, locale, visit.timezone),
        time: clockText(visit.time?.trim(), locale, visit.timezone) || '—',
      })}
      no={v.cancelNo}
      yes={v.cancelYes}
      changes={changes}
      t={t}
      onNo={changes.keepVisit}
      onYes={() => void changes.cancel()}
    />
  );
}

function Question(props: {
  label: string;
  text: string;
  no: string;
  yes: string;
  style?: object;
  changes: PanelProps['changes'];
  t: Dictionary;
  onNo: () => void;
  onYes: () => void;
}) {
  const large = useLargeText();
  const { t } = props;
  const { changeFailure, busy } = props.changes;
  const button = large ? { width: '100%' as const } : styles.askButton;
  return (
    <View role="alertdialog" aria-label={props.label} style={[styles.ask, props.style]}>
      <Text style={styles.askText}>{props.text}</Text>
      <FormFeedback
        failure={
          changeFailure
            ? {
                message: changeFailure === 'pending' ? t.loading : t.error.network,
                retry: props.onYes,
              }
            : null
        }
        retryLabel={t.retry}
        busy={busy}
      />
      <View style={styles.askButtons}>
        <View style={button}>
          <Button kind="secondary" label={props.no} disabled={busy} onPress={props.onNo} />
        </View>
        <View style={button}>
          <Button label={props.yes} busy={busy} onPress={props.onYes} />
        </View>
      </View>
    </View>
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
  useTheme();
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
  time,
  pressed,
  busy,
  select,
}: {
  slot: Slot;
  /** As the salon's country writes it. */
  time: string;
  pressed: boolean;
  busy: boolean;
  select: (slot: Slot) => void;
}) {
  useTheme();
  return <Chip label={time} pressed={pressed} disabled={busy} onPress={() => select(slot)} />;
});

const styles = themedStyles(() => ({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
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
  dayChipOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  dayWeek: { fontSize: 12, color: colors.muted, textTransform: 'capitalize' },
  dayNumber: { fontSize: 18, fontWeight: '700', color: colors.ink },
  onText: { color: colors.onAccent },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
}));
