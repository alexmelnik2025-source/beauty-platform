import { StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import { addDays, INTL_LOCALE, isScheduleDate, monthTitle, weekdayName } from '../day';
import type { Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { monthStart, weekStart } from '../week';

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
  const dayLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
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
  return (
    <View testID="month-calendar">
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
            {weekdayName(i + 1, locale, 'short')}
          </Text>
        ))}
      </View>
      {weeks.map((monday) => (
        <View key={monday} style={styles.week}>
          {days.map((i) => {
            const date = addDays(monday, i);
            if (date < month || date >= next) return <View key={date} style={styles.day} />;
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
                  styles.day,
                  on && styles.on,
                  on && (date === from || i === 0) && styles.first,
                  on && (date === to || i === 6) && styles.last,
                ]}
              >
                <Text
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  style={[styles.number, past && styles.past, on && styles.numberOn]}
                >
                  {Number(date.slice(-2))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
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
  // Seven columns share 320 px, so the width may fall below 44; the height never does.
  day: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: colors.ink },
  first: { borderTopLeftRadius: 12, borderBottomLeftRadius: 12 },
  last: { borderTopRightRadius: 12, borderBottomRightRadius: 12 },
  number: { maxWidth: '100%', fontSize: 16, color: colors.ink },
  numberOn: { color: colors.card, fontWeight: '700' },
  past: { color: colors.muted, opacity: 0.5 },
});
