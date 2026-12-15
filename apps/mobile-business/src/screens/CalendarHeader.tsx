import { useMemo, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import { addDays, dayTitle } from '../day';
import type { Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { weekStart } from '../week';

export function CalendarHeader(props: {
  date: string;
  today: string;
  locale: Locale;
  hours: string;
  t: Dictionary;
  onDate: (date: string) => void;
  staffLabel: string;
  canFilter: boolean;
  filtering: boolean;
  filtered: boolean;
  onFilter: () => void;
  list: boolean;
  onToggle: () => void;
}) {
  const { date, today, locale, t, onDate } = props;
  const [month, setMonth] = useState<string | null>(null);
  const openDate = () => setMonth(month ? null : date.slice(0, 7) + '-01');
  const select = (day: string) => {
    setMonth(null);
    onDate(day);
  };
  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
      timeZone: 'UTC',
      ...options,
    }).format(new Date(day));
  const title = date === today ? t.day.today : format(date, { day: 'numeric', month: 'long' });
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) > 32) {
            setMonth(null);
            onDate(addDays(date, g.dx < 0 ? 7 : -7));
          }
        },
      }),
    [date, onDate],
  );
  const monday = weekStart(date);
  return (
    <>
      <View testID="calendar-header" style={[s.row, s.header]}>
        <View style={s.dateColumn}>
          <Pressable
            testID="calendar-date"
            accessibilityRole="button"
            accessibilityLabel={title}
            aria-expanded={!!month}
            onPress={openDate}
          >
            <Text style={s.title}>{title} ⌄</Text>
          </Pressable>
          <Text
            accessibilityRole="header"
            accessibilityLabel={dayTitle(date, locale)}
            style={s.subtitle}
          >
            {format(date, { weekday: 'long' })}
            {props.hours && ' · ' + props.hours}
          </Text>
        </View>
        {date !== today && (
          <Button kind="link" compact label={t.day.today} onPress={() => select(today)} />
        )}
        {props.canFilter && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.navigation.specialist + ': ' + props.staffLabel}
            aria-expanded={props.filtering}
            style={[s.circle, props.filtered && s.active]}
            onPress={props.onFilter}
          >
            <View style={s.filter}>
              {[18, 12, 6].map((w) => (
                <View
                  key={w}
                  style={{
                    width: w,
                    height: 2,
                    backgroundColor: props.filtered ? 'white' : colors.ink,
                  }}
                />
              ))}
            </View>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.day.list + ' / ' + t.day.grid}
          aria-pressed={props.list}
          style={[s.circle, props.list && s.active]}
          onPress={props.onToggle}
        >
          <Text style={{ fontSize: 21, color: props.list ? 'white' : colors.ink }}>
            {props.list ? '☰' : '▦'}
          </Text>
        </Pressable>
      </View>
      {month && (
        <View testID="calendar-month" style={s.picker}>
          <View style={s.row}>
            <Button
              kind="link"
              compact
              label="‹"
              a11yLabel={t.day.previousMonth}
              onPress={() => setMonth(addDays(month, -1).slice(0, 7) + '-01')}
            />
            <Text style={s.monthName}>{format(month, { month: 'long', year: 'numeric' })}</Text>
            <Button
              kind="link"
              compact
              label="›"
              a11yLabel={t.day.nextMonth}
              onPress={() => setMonth(addDays(month, 32).slice(0, 7) + '-01')}
            />
          </View>
          {Array.from({ length: 6 }, (_, w) => (
            <View key={w} style={s.week}>
              {Array.from({ length: 7 }, (_, i) => {
                const day = addDays(weekStart(month), 7 * w + i);
                return (
                  <Pressable
                    key={day}
                    testID={'pick-' + day}
                    accessibilityRole="button"
                    accessibilityLabel={dayTitle(day, locale)}
                    accessibilityState={{ selected: day === date }}
                    onPress={() => select(day)}
                    style={s.day}
                  >
                    <Text
                      style={[
                        s.number,
                        day.slice(0, 7) !== month.slice(0, 7) && s.muted,
                        day === date && s.today,
                      ]}
                    >
                      {Number(day.slice(-2))}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      )}
      <View testID={'week-' + date} style={s.week} {...swipe.panHandlers}>
        {Array.from({ length: 7 }, (_, i) => {
          const day = addDays(monday, i);
          return (
            <Pressable
              key={day}
              testID={'day-' + day}
              accessibilityRole="button"
              accessibilityLabel={dayTitle(day, locale)}
              accessibilityState={{ selected: day === date }}
              style={s.day}
              onPress={() => (day === date ? openDate() : select(day))}
            >
              <Text style={s.subtitle}>{format(day, { weekday: 'short' })}</Text>
              <Text style={[s.number, day === date && s.selected, day === today && s.today]}>
                {Number(day.slice(-2))}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  header: { flexWrap: 'wrap' },
  dateColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, maxWidth: '100%' },
  title: { fontSize: 26, fontWeight: '800', color: colors.ink },
  subtitle: { fontSize: 12, color: colors.muted },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'white',
  },
  active: { backgroundColor: colors.ink },
  filter: { gap: 3, alignItems: 'center' },
  picker: { backgroundColor: 'white', padding: 6, borderRadius: 16 },
  monthName: { flex: 1, textAlign: 'center', fontWeight: '600' },
  week: { flexDirection: 'row' },
  day: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  number: {
    fontWeight: '700',
    minWidth: 28,
    textAlign: 'center',
    borderRadius: 14,
    overflow: 'hidden',
    lineHeight: 26,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  selected: { borderColor: colors.ink },
  today: { backgroundColor: colors.ink, color: 'white' },
  muted: { color: colors.muted },
});
