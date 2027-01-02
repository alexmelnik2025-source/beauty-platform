import { Text, View, type ScrollViewProps } from 'react-native';
import { clockText } from '../american';
import { analysisAmount } from '../analysis';
import type { Locale, SalonDayPlan } from '../api';
import { dayTitle } from '../day';
import { fill } from '../i18n';
import {
  bareAmount,
  planBar,
  planFigures,
  planMissing,
  planProgress,
  type PlanFigures,
} from '../salonPlan';
import { salonPlanWords } from '../salonPlanWords';
import { themedStyles } from '../theme';
import { colors, Pressable } from '../ui';
import { calendarHeaderWords } from './calendarHeaderWords';
import { DaySummaryScreen } from './DaySummaryScreen';

const clock = (minutes: number) =>
  clockText(
    `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
  ).replace(/^0?(\d+):00$/, '$1');

/** The line of the day summary that opens the plan; the owner without one opens the goals. */
export function DayPlanRow(props: {
  plan: SalonDayPlan;
  today: string;
  locale: Locale;
  owner: boolean;
  onOpen: () => void;
  onGoals: () => void;
}) {
  const w = salonPlanWords[props.locale];
  const figures = planFigures(props.plan);
  if (!figures && !(props.owner && props.plan.targetGrosze === null)) return null;
  const title = figures ? (props.plan.date === props.today ? w.today : w.day) : w.set;
  const value = figures && planProgress(props.plan, figures, props.today, props.locale);
  return (
    <Pressable
      testID="day-plan-open"
      accessibilityRole="button"
      accessibilityLabel={[title, value].filter(Boolean).join(': ')}
      onPress={figures ? props.onOpen : props.onGoals}
      style={[styles.card, styles.row]}
    >
      <Text style={[styles.name, styles.grow]}>{title}</Text>
      <View style={styles.end}>
        {value ? <Text style={[styles.name, styles.shrink]}>{value}</Text> : null}
        <Text aria-hidden style={styles.muted}>
          ›
        </Text>
      </View>
    </Pressable>
  );
}

/** N34 "Plan na dziś" (docs/vibni/kalendar-3-mesyac-celi.png, in the middle). */
export function DayPlanScreen(props: {
  plan: SalonDayPlan;
  today: string;
  locale: Locale;
  refreshProps: ScrollViewProps;
  onBack: () => void;
  /** The owner only. */
  onGoals?: () => void;
}) {
  const { plan, locale } = props;
  const w = salonPlanWords[locale];
  const money = (amount: number) => analysisAmount(amount, plan.currency, locale);
  const total = planFigures(plan);
  const people = plan.staff.filter(
    (row) => row.start !== null || row.visits > 0 || !!row.targetGrosze,
  );
  return (
    <DaySummaryScreen
      testID="day-plan"
      back={calendarHeaderWords[locale].title}
      title={plan.date === props.today ? w.today : w.day}
      subtitle={plan.date === props.today ? undefined : dayTitle(plan.date, locale)}
      onBack={props.onBack}
      refreshProps={props.refreshProps}
    >
      {total ? (
        <View style={styles.tiles}>
          {(
            [
              [w.target, total.targetGrosze ?? 0],
              [w.booked, total.bookedGrosze],
              [w.earned, total.earnedGrosze],
            ] as const
          ).map(([label, amount]) => (
            <View key={label} accessible style={styles.tile}>
              <Text style={styles.muted}>{label}</Text>
              <Text style={styles.big}>{money(amount)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {people.length ? (
        <View style={styles.card}>
          {people.map((row, i) => {
            const missing = planMissing(row);
            const state =
              missing === null
                ? null
                : missing === 0
                  ? w.reached
                  : fill(w.missing, { amount: money(missing) });
            const hours =
              row.start === null || row.end === null
                ? null
                : `${clock(row.start)}–${clock(row.end)}`;
            return (
              <View
                key={row.id}
                accessible
                testID={'day-plan-' + row.id}
                style={[styles.person, i > 0 && styles.line]}
              >
                <View style={styles.head}>
                  <Text style={[styles.name, styles.grow]}>
                    {row.displayName}
                    {hours ? <Text style={styles.muted}> {hours}</Text> : null}
                  </Text>
                  {state ? (
                    <Text style={missing === 0 ? styles.name : styles.muted}>{state}</Text>
                  ) : null}
                </View>
                {row.targetGrosze ? <Bar row={row} /> : null}
                <Text style={styles.muted}>
                  {fill(w.line, {
                    earned: bareAmount(row.earnedGrosze, locale),
                    booked: bareAmount(row.bookedGrosze, locale),
                    target: money(row.targetGrosze ?? 0),
                  })}
                </Text>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={styles.muted}>{w.empty}</Text>
      )}
      <Text style={styles.muted}>{w.note}</Text>
      {props.onGoals ? (
        <Pressable
          testID="day-plan-goals"
          accessibilityRole="button"
          accessibilityLabel={w.title}
          onPress={props.onGoals}
          style={[styles.card, styles.row]}
        >
          <Text style={[styles.name, styles.grow]}>{w.title}</Text>
          <Text aria-hidden style={styles.muted}>
            ›
          </Text>
        </Pressable>
      ) : null}
    </DaySummaryScreen>
  );
}

/** Black is earned, grey is booked, the light rest is what the goal still needs. */
function Bar({ row }: { row: PlanFigures }) {
  const { earned, booked } = planBar(row);
  return (
    <View aria-hidden style={styles.track}>
      <View style={[styles.fill, styles.bookedFill, { width: `${booked}%` }]} />
      <View style={[styles.fill, styles.earnedFill, { width: `${earned}%` }]} />
    </View>
  );
}

const styles = themedStyles(() => ({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    flexBasis: 'auto',
    padding: 12,
    gap: 4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  big: { fontSize: 20, fontWeight: '700', color: colors.ink },
  card: {
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  person: { paddingVertical: 12, gap: 6 },
  line: { borderTopWidth: 1, borderColor: colors.line },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    columnGap: 8,
  },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  end: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  shrink: { flexShrink: 1 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  name: { maxWidth: '100%', fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { maxWidth: '100%', fontSize: 14, fontWeight: '400', color: colors.muted },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  bookedFill: { backgroundColor: colors.muted },
  earnedFill: { backgroundColor: colors.accent },
}));
