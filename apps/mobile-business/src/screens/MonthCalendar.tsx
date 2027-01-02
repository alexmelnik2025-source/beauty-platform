import { intlLocale, weekOrder } from '../american';
import { useState, type ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { addDays, isScheduleDate, monthTitle, weekdayName } from '../day';
import type { Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { monthStart, weekStart } from '../week';
import { themedStyles } from '../theme';

/** One month to pick a day or a period from; days before `min` cannot be picked. */
export function MonthCalendar(props: {
  month: string;
  /** The picked days, both included; null = nothing yet. */
  from: string | null;
  to: string | null;
  min: string;
  locale: Locale;
  t: Dictionary;
  disabled: boolean;
  onMonth: (month: string) => void;
  onPick: (date: string) => void;
}) {
  const { month, from, to, min, locale, t } = props;
  const next = monthStart(month, 1);
  const dayLabel = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const weeks: string[] = [];
  for (let monday = weekStart(month); monday < next; monday = addDays(monday, 7)) {
    weeks.push(monday);
  }
  const days = [0, 1, 2, 3, 4, 5, 6];
  const weekdays = weekOrder();
  function renderDay(date: string, i: number, list: boolean) {
    if (date < month || date >= next) return list ? null : <View key={date} style={styles.day} />;
    const on = from !== null && to !== null && date >= from && date <= to;
    const past = date < min;
    return (
      <Pressable
        key={date}
        testID={'pick-' + date}
        accessibilityRole="button"
        accessibilityLabel={dayLabel.format(new Date(date))}
        accessibilityState={{ selected: on, disabled: past || props.disabled }}
        aria-pressed={on}
        disabled={past || props.disabled}
        onPress={() => props.onPick(date)}
        style={[
          list ? styles.row : styles.day,
          on && styles.on,
          on && (list || date === from || i === 0) && styles.first,
          on && (list || date === to || i === 6) && styles.last,
        ]}
      >
        <Text
          adjustsFontSizeToFit={!list}
          numberOfLines={list ? undefined : 1}
          style={[styles.number, past && styles.past, on && styles.numberOn]}
        >
          {list
            ? `${Number(date.slice(-2))} · ${weekdayName(weekdays[i]!, locale)}`
            : Number(date.slice(-2))}
        </Text>
      </Pressable>
    );
  }

  return (
    <CalendarLayout
      renderList={() =>
        weeks.flatMap((monday) => days.map((i) => renderDay(addDays(monday, i), i, true)))
      }
    >
      <View style={styles.header}>
        <Button
          kind="link"
          label="‹"
          a11yLabel={t.day.previousMonth}
          disabled={props.disabled || month <= monthStart(min)}
          onPress={() => props.onMonth(monthStart(month, -1))}
        />
        <Text accessibilityLiveRegion="polite" style={styles.title}>
          {monthTitle(month, locale)}
        </Text>
        <Button
          kind="link"
          label="›"
          a11yLabel={t.day.nextMonth}
          disabled={props.disabled || !isScheduleDate(next)}
          onPress={() => props.onMonth(next)}
        />
      </View>
      <View aria-hidden style={styles.week}>
        {days.map((i) => (
          <Text key={i} adjustsFontSizeToFit numberOfLines={1} style={styles.weekday}>
            {weekdayName(weekdays[i]!, locale, 'short')}
          </Text>
        ))}
      </View>
      {weeks.map((monday) => (
        <View key={monday} style={styles.week}>
          {days.map((i) => renderDay(addDays(monday, i), i, false))}
        </View>
      ))}
    </CalendarLayout>
  );
}

const target = 44;

function CalendarLayout({
  children: [header, weekdays, weeks],
  renderList,
}: {
  children: [ReactNode, ReactNode, ReactNode];
  renderList: () => ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState<number>();
  // Measure inside the form's padding and border. Keep extra room for enlarged weekday labels.
  const list = width !== undefined && width < 7 * target * Math.max(1, fontScale);
  return (
    <View
      testID="month-calendar"
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      {header}
      {list ? (
        renderList()
      ) : (
        <>
          {weekdays}
          {weeks}
        </>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
    color: colors.ink,
  },
  week: { flexDirection: 'row', marginBottom: 2 },
  weekday: { flex: 1, minWidth: 0, textAlign: 'center', fontSize: 13, color: colors.muted },
  row: {
    minWidth: target,
    minHeight: target,
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 2,
  },
  day: {
    flex: 1,
    minWidth: target,
    minHeight: target,
    alignItems: 'center',
    justifyContent: 'center',
  },
  on: { backgroundColor: colors.accent },
  first: { borderTopLeftRadius: 12, borderBottomLeftRadius: 12 },
  last: { borderTopRightRadius: 12, borderBottomRightRadius: 12 },
  number: { maxWidth: '100%', fontSize: 16, color: colors.ink },
  numberOn: { color: colors.onAccent, fontWeight: '700' },
  past: { color: colors.muted, opacity: 0.5 },
}));
