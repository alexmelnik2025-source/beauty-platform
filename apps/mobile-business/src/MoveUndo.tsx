import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { clockText } from './american';
import type { BusinessApi, Calendar } from './api';
import { gridUndo } from './calendarGridWords';
import { timeIn } from './day';
import type { SalonChoice } from './screens/SalonsScreen';
import type { Dictionary } from './i18n';
import { colors, Pressable } from './ui';

type Visit = Calendar['appointments'][number];
type Move = {
  before: Visit;
  after: Visit;
  expires: number;
};

export function restoreMove(
  api: BusinessApi,
  salon: Pick<SalonChoice, 'orgId' | 'locationId'>,
  { before, after }: Move,
) {
  return api.reschedule(
    salon.orgId,
    salon.locationId,
    before.id,
    after.version,
    before.start,
    before.durationMinutes,
    before.staff.id,
  );
}

export function useMoveUndo(scope: string) {
  const [move, setMove] = useState<Move | null>(null);
  const current = useRef<Move | null>(null);
  const clear = useCallback(() => {
    current.current = null;
    setMove(null);
  }, []);
  useEffect(() => clear(), [scope, clear]);
  useEffect(() => {
    if (!move) return;
    const timer = setTimeout(clear, Math.max(0, move.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [move, clear]);

  const offer = useCallback(
    (before: Visit, after: Visit) => {
      // The detail read following the write may already include somebody else's edit.
      if (
        after.id !== before.id ||
        after.locationId !== before.locationId ||
        after.version !== before.version + 1 ||
        after.status !== 'confirmed'
      ) {
        clear();
        return;
      }
      const next = { before, after, expires: Date.now() + 10_000 };
      current.current = next;
      setMove(next);
    },
    [clear],
  );

  function take() {
    // Timers can be suspended in the background. Never reuse a previous button or double tap.
    if (!move || current.current !== move) return;
    clear();
    if (Date.now() < move.expires) return move;
  }
  return { move, offer, take, clear };
}

export function MoveUndo({
  move,
  t,
  timeZone,
  onUndo,
}: {
  move: Move;
  t: Dictionary;
  timeZone: string;
  onUndo: () => void;
}) {
  const { before, after } = move;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.min(10, Math.ceil((move.expires - now) / 1000)));
  const describe = (visit: Visit) =>
    [
      before.date !== after.date && visit.date.slice(5).split('-').reverse().join('.'),
      before.durationMinutes !== after.durationMinutes
        ? clockText(visit.time) + '–' + timeIn(visit.end, timeZone)
        : clockText(visit.time),
      before.staff.id !== after.staff.id && visit.staff.displayName,
    ]
      .filter(Boolean)
      .join(' ');
  const text =
    (after.customer?.name || t.day.walkIn) + ' · ' + describe(before) + ' → ' + describe(after);
  const undo = gridUndo(t);
  return (
    <View style={styles.bar}>
      <Text style={styles.message} accessibilityLiveRegion="polite">
        {text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={undo + ' · ' + text}
        onPress={onUndo}
        style={styles.action}
      >
        <Text style={styles.label}>{undo}</Text>
        <Text style={styles.timer}>0:{String(seconds).padStart(2, '0')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.ink,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  message: { color: colors.card, fontSize: 15, flexGrow: 1, flexBasis: 140, flexShrink: 1 },
  action: { maxWidth: '100%', justifyContent: 'center' },
  timer: { color: colors.card, textAlign: 'center', fontVariant: ['tabular-nums'], fontSize: 13 },
  label: { color: colors.card, fontSize: 15, fontWeight: '700' },
});
