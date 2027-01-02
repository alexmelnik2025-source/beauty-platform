import { intlLocale } from '../american';
import { staffLinkWords } from '../locales/staffLinkWords';
import { useReducedMotion } from '../useReducedMotion';
import { useCalendarNavigation } from '../calendarNavigation';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  ScrollView,
  useWindowDimensions,
  Text,
  View,
} from 'react-native';
import type { Locale } from '../api';
import { addDays, dayHeading, dayTitle, columnWeekday } from '../day';
import type { Dictionary } from '../i18n';
import { Button, colors, Pressable } from '../ui';
import { ClientFiltersSheet } from './ClientFiltersSheet';
import { calendarHeaderWords } from './calendarHeaderWords';
import { WeekStrip } from './WeekStrip';
import { badge } from '../notifications';
import { monthStart, weekStart } from '../week';
import { themedStyles } from '../theme';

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
  canFilter: boolean;
  ownStaffId?: string | null;
  /** A specialist's switch between everyone and the own column. */
  scope?: ReactNode;
  staff: { id: string; displayName: string }[];
  staffId: string | null;
  onStaff: (id: string | null) => void;
  /** Visits, and money for those who may see it. */
  summary: string;
  onSummary: () => void;
  /** The week stays open under the date (kept on this device for the person). */
  weekPinned: boolean;
  onPinWeek: (pinned: boolean) => void;
}) {
  const { date, today, locale, t, onDate } = props;
  const { width, fontScale = 1 } = useWindowDimensions();
  // Start with the sheet insets, then use the actual scrollable width.
  const [monthWidth, setMonthWidth] = useState(width - 32);
  const listDates = monthWidth < 7 * 44 * Math.max(1, fontScale);
  const words = calendarHeaderWords[locale];
  const navigation = useCalendarNavigation();
  const openOverview = () => {
    navigation.jump.current = null;
    navigation.open('week');
    props.onWeek();
  };
  const [month, setMonth] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const reduced = useReducedMotion();
  const monthHeading = useRef<ComponentRef<typeof View>>(null);
  const openMonth = () => setMonth(monthStart(date));
  const select = (day: string) => {
    setMonth(null);
    onDate(day);
  };
  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: 'UTC',
      ...options,
    }).format(new Date(day));
  const title = dayHeading(date, locale);
  const monday = weekStart(date);
  return (
    <>
      <View testID="calendar-header" style={s.stack}>
        <View style={s.row}>
          <View accessibilityRole="header" style={s.dateColumn}>
            <Pressable
              testID="calendar-date"
              accessibilityRole="button"
              accessibilityLabel={date === today ? t.day.today + ' · ' + title : title}
              aria-expanded={panelOpen}
              onPress={() => setPanelOpen(!panelOpen)}
              style={s.date}
            >
              <Text style={s.title}>
                {title} {panelOpen ? '⌃' : '⌄'}
              </Text>
            </Pressable>
          </View>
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
        {(panelOpen || props.weekPinned) && (
          <WeekStrip
            date={date}
            today={today}
            locale={locale}
            weekday={(day) => columnWeekday(format(day, { weekday: 'short' }), locale)}
            onDate={select}
            onOpen={openMonth}
          />
        )}
        {panelOpen && (
          <View testID="calendar-panel" style={s.panel}>
            {/* The line stays while another day loads, so that the grid does not jump. */}
            <Text testID="calendar-hours" aria-hidden={!props.hours} style={s.subtitle}>
              {props.hours || ' '}
            </Text>
            <View style={s.panelActions}>
              <Pressable
                testID="calendar-month-open"
                accessibilityRole="button"
                accessibilityLabel={t.week.month}
                onPress={openMonth}
                style={s.panelAction}
              >
                <Text style={s.actionText}>{t.week.month} ›</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.week.open}
                onPress={openOverview}
                style={s.panelAction}
              >
                <Text style={s.actionText}>{t.week.open} ›</Text>
              </Pressable>
              <Pressable
                testID="calendar-pin-week"
                accessibilityRole="button"
                accessibilityLabel={words.pinWeek}
                accessibilityState={{ selected: props.weekPinned }}
                aria-pressed={props.weekPinned}
                onPress={() => props.onPinWeek(!props.weekPinned)}
                style={[s.panelAction, props.weekPinned && s.active]}
              >
                <Text style={[s.actionText, props.weekPinned && s.light]}>{words.pinWeek}</Text>
              </Pressable>
            </View>
          </View>
        )}
        <View testID="calendar-summary">
          <Pressable
            testID="calendar-summary-action"
            accessibilityRole="button"
            accessibilityLabel={[words.open, words.title, props.summary]
              .filter(Boolean)
              .join(' · ')}
            onPress={props.onSummary}
            style={s.summary}
          >
            <Text style={[s.summaryText, s.summaryLine]}>{props.summary || words.title}</Text>
            <Text aria-hidden style={s.summaryText}>
              ›
            </Text>
          </Pressable>
        </View>
      </View>
      {props.scope}
      {props.canFilter && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="calendar-filter"
          contentContainerStyle={s.chips}
        >
          {[{ id: null, displayName: words.all }, ...props.staff].map((person, index) => {
            const name = person.displayName?.trim();
            const mine = person.id && person.id === props.ownStaffId;
            const label = mine
              ? staffLinkWords[locale].visits
              : name || `${t.navigation.specialist} ${index}`;
            const selected = person.id === props.staffId;
            return (
              <Pressable
                key={person.id ?? 'all'}
                accessibilityRole="button"
                accessibilityLabel={
                  mine
                    ? [label, name].filter(Boolean).join(' · ')
                    : person.id !== null && !name
                      ? label
                      : t.navigation.specialist +
                        ': ' +
                        (person.id === null ? t.navigation.allStaff : name)
                }
                accessibilityState={{ selected }}
                aria-pressed={selected}
                style={{ justifyContent: 'center', maxWidth: width - 64 }}
                onPress={() => props.onStaff(person.id)}
              >
                <View style={[s.chip, selected && s.active]}>
                  <Text style={[s.actionText, selected && s.light]}>{label}</Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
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
                <Text style={[{ color: colors.text }, s.monthName]}>
                  {format(month, { month: 'long', year: 'numeric' })}
                </Text>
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
          <View
            testID="calendar-month"
            onLayout={({ nativeEvent }) => setMonthWidth(nativeEvent.layout.width)}
          >
            <View aria-hidden style={s.week}>
              {!listDates &&
                Array.from({ length: 7 }, (_, i) => (
                  <Text
                    key={i}
                    adjustsFontSizeToFit
                    numberOfLines={Platform.OS === 'web' ? undefined : 1}
                    style={[s.subtitle, { flex: 1, minWidth: 0, textAlign: 'center' }]}
                  >
                    {columnWeekday(format(addDays(monday, i), { weekday: 'short' }), locale)}
                  </Text>
                ))}
            </View>
            {Array.from({ length: 6 }, (_, w) => (
              <View key={w} style={listDates ? undefined : s.week}>
                {Array.from({ length: 7 }, (_, i) => {
                  const day = addDays(weekStart(month), 7 * w + i);
                  const label =
                    day.slice(0, 4) === month.slice(0, 4)
                      ? dayTitle(day, locale)
                      : format(day, {
                          weekday: 'long',
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        });
                  return (
                    <Pressable
                      key={day}
                      testID={'pick-' + day}
                      accessibilityRole="button"
                      accessibilityLabel={
                        day === today && Platform.OS !== 'web' ? t.day.today + ' · ' + label : label
                      }
                      aria-current={day === today && Platform.OS === 'web' ? 'date' : undefined}
                      accessibilityState={{ selected: day === date }}
                      aria-pressed={day === date}
                      onPress={() => select(day)}
                      style={listDates ? s.dateRow : s.day}
                    >
                      <Text
                        style={[
                          { color: colors.text },
                          listDates ? s.dateLabel : s.number,
                          day.slice(0, 7) !== month.slice(0, 7) && s.muted,
                          day === today && s.selected,
                          day === date && s.today,
                        ]}
                      >
                        {listDates ? label : Number(day.slice(-2))}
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
      {/* The grid is measured from here when another screen asks for a certain hour. */}
      <View ref={navigation.strip} collapsable={false} />
    </>
  );
}

const s = themedStyles(() => ({
  stack: { gap: 6 },
  panel: { gap: 4 },
  panelActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  panelAction: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
  },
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
    color: colors.onAccent,
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 5,
    fontSize: 12,
  },

  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dateColumn: { flex: 1, minWidth: 0 },
  date: { minHeight: 44, justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink },
  subtitle: { fontSize: 12, color: colors.muted },
  summary: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.summary,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 8,
  },
  summaryText: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.onAccent },
  summaryLine: { flexGrow: 1 },
  actionText: { color: colors.ink, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  chips: { gap: 6, paddingRight: 2, alignItems: 'center' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  active: { backgroundColor: colors.summary, borderColor: colors.summary },
  light: { color: colors.onAccent },
  monthName: { fontSize: 16, textAlign: 'center', fontWeight: '600' },
  week: { flexDirection: 'row' },
  dateRow: { minWidth: 44, minHeight: 44, justifyContent: 'center' },
  dateLabel: {
    fontWeight: '700',
    padding: 8,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  day: { flex: 1, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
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
  selected: { borderColor: colors.accent },
  today: { backgroundColor: colors.accent, color: colors.onAccent },
  muted: { color: colors.muted },
}));
