import { useReducedMotion } from '../useReducedMotion';
import { useCalendarNavigation } from '../calendarNavigation';
import { weekStripId } from '../usePagerDrag';
import { useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, PanResponder, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import { addDays, dayTitle } from '../day';
import type { Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { ClientFiltersSheet } from './ClientFiltersSheet';
import { badge } from '../notifications';
import { monthStart, weekStart } from '../week';

export function CalendarHeader(props: {
  unread: number;
  onWeek: () => void;
  onBell: () => void;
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
  const navigation = useCalendarNavigation();
  const openOverview = (mode: 'week' | 'month') => {
    navigation.jump.current = null;
    navigation.open(mode);
    if (props.filtering) props.onFilter();
    props.onWeek();
  };
  useLayoutEffect(() => {
    if (navigation.jump.current?.date === date && props.list) props.onToggle();
  }, [date, navigation, props.list, props.onToggle]);
  const [month, setMonth] = useState<string | null>(null);
  const reduced = useReducedMotion();
  const monthHeading = useRef<ComponentRef<typeof View>>(null);
  const openDate = () => setMonth(monthStart(date));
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
      <View testID="calendar-header">
        <View style={[s.row, s.header]}>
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
          </View>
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
                      backgroundColor: props.filtered ? colors.card : colors.ink,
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
            <Text style={{ fontSize: 21, color: props.list ? colors.card : colors.ink }}>
              {props.list ? '☰' : '▦'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.unread
                ? `${t.notifications.open} (${badge(props.unread)})`
                : t.notifications.open
            }
            onPress={props.onBell}
            style={s.bell}
          >
            <View aria-hidden style={s.bellDome} />
            <View aria-hidden style={s.bellRim} />
            <View aria-hidden style={s.bellClapper} />
            {props.unread > 0 && (
              <Text aria-hidden style={s.count}>
                {badge(props.unread)}
              </Text>
            )}
          </Pressable>
        </View>
        <View style={[s.row, s.header]}>
          <View style={{ flex: 1, minWidth: 74 }}>
            <Text
              accessibilityRole="header"
              accessibilityLabel={dayTitle(date, locale)}
              style={s.subtitle}
            >
              {format(date, { weekday: 'long' })}
              {props.hours && ' · ' + props.hours}
            </Text>
          </View>
          <View style={s.links}>
            <Button
              compact
              kind="link"
              label={t.week.short}
              a11yLabel={t.week.open}
              onPress={() => openOverview('week')}
            />
            <Text aria-hidden style={s.subtitle}>
              ·
            </Text>
            <Button
              compact
              kind="link"
              label={t.week.shortMonth}
              a11yLabel={t.week.openMonth}
              onPress={() => openOverview('month')}
            />
          </View>
        </View>
      </View>
      {month && (
        <ClientFiltersSheet
          testID="calendar-sheet"
          reducedMotion={reduced}
          onShow={() => {
            const target = monthHeading.current;
            if (!target) return;
            if (Platform.OS === 'web') target.focus();
            else AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
          }}
          closeLabel={t.visit.close}
          onClose={() => setMonth(null)}
          title={
            <View style={[s.row, { flex: 1 }]} testID="calendar-month-header">
              <Button
                kind="link"
                compact
                label="‹"
                a11yLabel={t.day.previousMonth}
                onPress={() => setMonth(monthStart(month, -1))}
              />
              <View
                ref={monthHeading}
                accessible
                tabIndex={-1}
                style={{ flex: 1 }}
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
              >
                <Text style={s.monthName}>{format(month, { month: 'long', year: 'numeric' })}</Text>
              </View>
              <Button
                kind="link"
                compact
                label="›"
                a11yLabel={t.day.nextMonth}
                onPress={() => setMonth(monthStart(month, 1))}
              />
            </View>
          }
        >
          <View testID="calendar-month">
            <View style={s.week}>
              {Array.from({ length: 7 }, (_, i) => (
                <Text key={i} style={[s.subtitle, { flex: 1, textAlign: 'center' }]}>
                  {format(addDays(monday, i), { weekday: 'short' })}
                </Text>
              ))}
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
                      aria-pressed={day === date}
                      onPress={() => select(day)}
                      style={s.day}
                    >
                      <Text
                        style={[
                          s.number,
                          day.slice(0, 7) !== month.slice(0, 7) && s.muted,
                          day === today && s.selected,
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
          <Button label={t.day.today} kind="secondary" onPress={() => select(today)} />
        </ClientFiltersSheet>
      )}
      <View
        ref={navigation.strip}
        collapsable={false}
        nativeID={weekStripId}
        testID={'week-' + date}
        style={s.week}
        {...swipe.panHandlers}
      >
        {Array.from({ length: 7 }, (_, i) => {
          const day = addDays(monday, i);
          return (
            <Pressable
              key={day}
              testID={'day-' + day}
              accessibilityRole="button"
              accessibilityLabel={dayTitle(day, locale)}
              accessibilityState={{ selected: day === date }}
              aria-pressed={day === date}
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
  links: { flexDirection: 'row', alignItems: 'center' },
  bell: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderRadius: 22,
  },
  bellDome: {
    width: 16,
    height: 15,
    borderWidth: 2,
    borderColor: colors.ink,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 0,
  },
  bellRim: { width: 20, height: 2, backgroundColor: colors.ink, borderRadius: 1 },
  bellClapper: {
    width: 6,
    height: 3,
    marginTop: 1,
    backgroundColor: colors.ink,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  count: {
    position: 'absolute',
    top: 0,
    right: 0,
    color: colors.card,
    backgroundColor: colors.ink,
    borderRadius: 10,
    paddingHorizontal: 5,
    fontSize: 12,
  },

  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  header: { flexWrap: 'wrap' },
  dateColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, maxWidth: '100%' },
  title: { fontSize: 23, fontWeight: '800', color: colors.ink },
  subtitle: { fontSize: 12, color: colors.muted },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  active: { backgroundColor: colors.ink },
  filter: { gap: 3, alignItems: 'center' },

  monthName: { fontSize: 16, textAlign: 'center', fontWeight: '600' },
  week: { flexDirection: 'row' },
  day: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  number: {
    fontWeight: '700',
    minWidth: 32,
    textAlign: 'center',
    borderRadius: 20,
    overflow: 'hidden',
    lineHeight: 30,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  selected: { borderColor: colors.ink },
  today: { backgroundColor: colors.ink, color: colors.card },
  muted: { color: colors.muted },
});
