import { intlLocale, weekOrder } from '../american';
import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { addDays, isScheduleDate, monthTitle } from '../day';
import type { Dictionary } from '../i18n';
import { monthWeeks, type DraftRange } from '../reportCalendar';
import { Button, colors, Pressable } from '../ui';
import { monthStart } from '../week';
import { reportPeriodWords } from './reportPeriodWords';
import { themedStyles } from '../theme';

/** A month to pick the days of a report from; its name opens the twelve months of a year. */
export function ReportCalendar({
  month,
  range,
  locale,
  t,
  onMonth,
  onPick,
}: {
  /** The first day of the month shown. */
  month: string;
  range: DraftRange;
  locale: Locale;
  t: Dictionary;
  onMonth: (month: string) => void;
  onPick: (date: string) => void;
}) {
  const w = reportPeriodWords[locale];
  const [year, setYear] = useState<number | null>(null);
  const { fontScale, width } = useWindowDimensions();
  // Seven days of 44 px on the smallest phones.
  const week = [styles.week, width < 345 && styles.wideWeek];
  const previous = monthStart(month, -1);
  const next = monthStart(month, 1);
  const dayLabel = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const { from } = range;
  const to = range.to ?? from;
  const title = monthTitle(month, locale);

  if (year !== null)
    return (
      <View testID="report-months" style={styles.months}>
        <View style={styles.header}>
          <Button
            kind="link"
            label="‹"
            a11yLabel={w.previousYear}
            disabled={!isScheduleDate(`${year - 1}-01-01`)}
            onPress={() => setYear(year - 1)}
          />
          <Text accessibilityLiveRegion="polite" style={styles.title}>
            {year}
          </Text>
          <Button
            kind="link"
            label="›"
            a11yLabel={w.nextYear}
            disabled={!isScheduleDate(`${year + 1}-12-31`)}
            onPress={() => setYear(year + 1)}
          />
        </View>
        <View style={styles.grid}>
          {Array.from({ length: 12 }, (_, i) => {
            const date = `${year}-${String(i + 1).padStart(2, '0')}-01`;
            const name = monthTitle(date, locale);
            const selected = date === month;
            return (
              <Pressable
                key={date}
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityState={{ selected }}
                onPress={() => {
                  onMonth(date);
                  setYear(null);
                }}
                style={[
                  styles.month,
                  fontScale >= 1.5 && styles.wideMonth,
                  selected && styles.selected,
                ]}
              >
                <Text style={[styles.monthText, selected && { color: colors.onAccent }]}>
                  {name.slice(0, -5)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );

  return (
    <View testID="report-calendar">
      <View style={styles.header}>
        <Button
          kind="link"
          label="‹"
          // «Прошлый месяц» below the days is another button.
          a11yLabel={`${t.day.previousMonth}: ${monthTitle(previous, locale)}`}
          disabled={!isScheduleDate(previous)}
          onPress={() => onMonth(previous)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ expanded: false }}
          onPress={() => setYear(Number(month.slice(0, 4)))}
          style={styles.titleButton}
        >
          <Text accessibilityLiveRegion="polite" style={styles.titleText}>
            {`${title} ▾`}
          </Text>
        </Pressable>
        <Button
          kind="link"
          label="›"
          a11yLabel={`${t.day.nextMonth}: ${monthTitle(next, locale)}`}
          disabled={!isScheduleDate(next)}
          onPress={() => onMonth(next)}
        />
      </View>
      <View aria-hidden style={week}>
        {weekOrder()
          .map((weekday) => w.weekdays[weekday - 1]!)
          .map((name) => (
            <Text key={name} maxFontSizeMultiplier={1.5} style={styles.weekday}>
              {name}
            </Text>
          ))}
      </View>
      {monthWeeks(month).map((monday) => (
        <View key={monday} style={week}>
          {[0, 1, 2, 3, 4, 5, 6].map((i) => {
            const date = addDays(monday, i);
            if (date < month || date >= next) return <View key={date} style={styles.day} />;
            const on = !!from && !!to && date >= from && date <= to;
            const end = date === from || date === range.to;
            return (
              <Pressable
                key={date}
                testID={'pick-' + date}
                accessibilityRole="button"
                accessibilityLabel={dayLabel.format(new Date(date))}
                accessibilityState={{ selected: on }}
                onPress={() => onPick(date)}
                style={styles.day}
              >
                {on && from !== to && (
                  <View
                    style={[
                      styles.band,
                      date === from && { left: '50%' },
                      date === to && { right: '50%' },
                    ]}
                  />
                )}
                <View style={[styles.circle, end && styles.selected]}>
                  <Text
                    maxFontSizeMultiplier={1.6}
                    style={[styles.number, end && { color: colors.onAccent, fontWeight: '700' }]}
                  >
                    {Number(date.slice(-2))}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  titleButton: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  titleText: { color: colors.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  title: {
    flex: 1,
    minWidth: 0,
    color: colors.ink,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  week: { flexDirection: 'row' },
  wideWeek: { marginHorizontal: -10 },
  weekday: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 4,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 3,
    bottom: 3,
    backgroundColor: colors.soft,
  },
  circle: {
    minWidth: 38,
    minHeight: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: colors.accent, borderColor: colors.accent },
  number: { fontSize: 16, color: colors.ink },
  months: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  month: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 'auto',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  wideMonth: { flexBasis: '45%' },
  monthText: { color: colors.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
}));
