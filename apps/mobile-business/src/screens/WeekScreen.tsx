import { intlLocale } from '../american';
import { calendarLoadWords } from '../locales/calendarLoadWords';
import { useEffect, useId, useMemo, useState } from 'react';
import { BackHandler, Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
import type { CalendarViewport } from '../CalendarGrid';
import { onlyColumn } from '../calendarColumns';
import { useCalendarNavigation } from '../calendarNavigation';
import type { BusinessApi, Locale, Calendar } from '../api';
import { monthWeeks, weekLoad, type LoadDay } from '../calendarLoad';
import { addDays, dayTitle } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Pressable } from '../ui';
import { monthStart, weekStart } from '../week';
import { colors, loadThemes } from '../colors';
import { LoadGrid } from './LoadGrid';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Selection = { anchor: string; action: 'open' | 'browse' | 'refresh' };
type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  date: string;
  today: string;
  viewport: CalendarViewport;
  // Kept for the day screen's existing route contract. A cell now opens the real day.
  renderGrid: (
    calendar: Calendar,
    date: string,
    refresh: () => Promise<void>,
    lock: (v: boolean) => void,
  ) => React.ReactNode;
  onOpenDay: (date: string) => void;
  /** "My calendar": count only this specialist's column. */
  onlyStaffId?: string | null;
  scope?: React.ReactNode;
  onBack: () => void;
};

export function WeekScreen({
  api,
  t,
  salon,
  date,
  viewport,
  today,
  locale,
  onOpenDay,
  onlyStaffId,
  scope,
  onBack,
}: Props) {
  const { mode, open, timeZone, jump } = useCalendarNavigation();
  function openDay(date: string, hour?: number) {
    jump.current = hour === undefined ? null : { date, hour, viewport };
    onOpenDay(date);
  }
  const w = t.week;
  const theme = loadThemes.light;
  const month = mode === 'month';
  const start = month ? monthStart : weekStart;
  const { orgId, locationId, role } = salon;
  const [selection, select] = useState<Selection>(() => ({ anchor: date, action: 'open' }));
  const { anchor, action } = selection;
  const from = start(anchor);
  // Share in-flight reads and neighbouring months' boundary weeks. Keep only summaries.
  const cache = useMemo(
    () => ({
      weeks: new Map<string, LoadDay[]>(),
      pending: new Map<string, Promise<LoadDay[]>>(),
    }),
    [api, orgId, locationId, role, today, timeZone, onlyStaffId],
  );
  const [result, setResult] = useState<{
    selection: Selection;
    cache: typeof cache;
    shown?: { month: boolean; from: string; days: LoadDay[] };
    failure?: { cause: unknown };
  } | null>(null);
  const current = result?.selection === selection && result.cache === cache ? result : null;
  const shown = result?.cache === cache && result.shown?.month === month ? result.shown : undefined;
  const error = current?.failure ? errorText(current.failure.cause, t) || t.error.network : '';
  const reload = () => select({ anchor, action: 'refresh' });

  useEffect(() => {
    let active = true;
    const starts = month ? monthWeeks(from) : [from];
    function read(monday: string) {
      const pending = cache.pending.get(monday);
      if (pending) return pending;
      const ready = cache.weeks.get(monday);
      if (action !== 'refresh' && ready) return ready;
      // The visible grid survives a failed refresh, but later ranges must fetch fresh data.
      if (ready) cache.weeks.delete(monday);
      const sunday = addDays(monday, 6);
      const request = api
        .calendarRange(orgId, locationId, monday, sunday)
        .then((calendar) => {
          // Check before onlyColumn turns missing collections into an empty schedule.
          if (
            (calendar.from !== undefined && calendar.from !== monday) ||
            (calendar.to !== undefined && calendar.to !== sunday) ||
            !Array.isArray(calendar.staff) ||
            !Array.isArray(calendar.appointments)
          )
            throw new Error('Invalid calendar week');
          const days = weekLoad(
            onlyStaffId ? onlyColumn(calendar, onlyStaffId) : calendar,
            monday,
            today,
          );
          cache.weeks.set(monday, days);
          // Keep about a quarter without limiting how far back the user can navigate.
          if (cache.weeks.size > 16) cache.weeks.delete(cache.weeks.keys().next().value!);
          return days;
        })
        .finally(() => cache.pending.delete(monday));
      cache.pending.set(monday, request);
      return request;
    }
    function load() {
      Promise.all(starts.map(read)).then(
        (weeks) => {
          if (active) setResult({ selection, cache, shown: { month, from, days: weeks.flat() } });
        },
        (cause: unknown) => {
          if (active)
            setResult((previous) => ({
              selection,
              cache,
              shown: previous?.cache === cache ? previous.shown : undefined,
              failure: { cause },
            }));
        },
      );
    }
    // Skip intermediate ranges when the user taps an arrow several times.
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (action === 'browse' && starts.some((d) => !cache.weeks.has(d) && !cache.pending.has(d))) {
      timer = setTimeout(load, 100);
    } else load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, orgId, locationId, onlyStaffId, cache, selection, from, action, month, today]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const browse = (step: -1 | 1) =>
    select(({ anchor }) => ({
      anchor: month ? monthStart(anchor, step) : addDays(anchor, step * 7),
      action: 'browse',
    }));
  function range(first: string, detail: 'short' | 'full' | 'year') {
    const format = (date: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(intlLocale(locale), {
        ...options,
        timeZone: 'UTC',
      }).format(new Date(date));
    if (month) {
      const name = format(first, { month: 'long' });
      return name.charAt(0).toUpperCase() + name.slice(1) + ' ' + first.slice(0, 4);
    }
    const last = addDays(first, 6);
    if (detail === 'year') {
      const dateWithYear = (date: string) =>
        format(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      return dateWithYear(first) + ' – ' + dateWithYear(last);
    }
    if (detail === 'full') return dayTitle(first, locale) + ' – ' + dayTitle(last, locale);
    const day = (date: string) => format(date, { day: 'numeric', month: 'long' });
    const sameMonth = monthStart(first) === monthStart(last);
    // "January 10–16" in the USA, "10–16 stycznia" elsewhere.
    if (sameMonth && intlLocale(locale) === 'en-US')
      return day(first) + '–' + Number(last.slice(-2));
    return (sameMonth ? Number(first.slice(-2)) : day(first)) + '–' + day(last);
  }
  const visible = shown?.from ?? from;
  const rangeId = useId();
  const firstYear = visible.slice(0, 4);
  const lastYear = addDays(visible, 6).slice(0, 4);
  const years = month
    ? ''
    : firstYear !== lastYear
      ? firstYear + '–' + lastYear
      : firstYear !== today.slice(0, 4)
        ? firstYear
        : '';
  // Web text autosizing changes rendered height independently of fontScale.
  const [large, setLarge] = useState(false);
  const ink = { color: theme.ink };
  function control(label: string, press: () => void, name = label) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        onPress={press}
        style={({ pressed }) => [
          s.control,
          name !== label && { backgroundColor: theme.card },
          pressed && { opacity: 0.6 },
        ]}
      >
        <Text
          onLayout={label === '‹' ? (e) => setLarge(e.nativeEvent.layout.height > 24) : undefined}
          style={[s.action, ink]}
        >
          {label}
        </Text>
      </Pressable>
    );
  }
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={s.screen}
      refreshControl={<RefreshControl refreshing={!current} onRefresh={reload} />}
    >
      <View style={[s.row, large && { flexWrap: 'wrap' }]}>
        {control(w.back, onBack)}
        <Text style={[s.salon, { color: theme.muted }]}>{salon.locationName}</Text>
      </View>
      <View style={s.row}>
        <Text accessibilityRole="header" style={[s.title, ink]}>
          {t.week.open}
        </Text>
      </View>
      {scope ? <View style={s.message}>{scope}</View> : null}
      <View style={[s.switcher, large && { flexDirection: 'column' }]}>
        {(['week', 'month'] as const).map((value) => (
          <Pressable
            key={value}
            accessibilityLabel={value === 'week' ? w.title : w.month}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === value }}
            aria-pressed={mode === value}
            onPress={() => {
              if (value !== mode) {
                open(value);
                select({ anchor, action: 'open' });
              }
            }}
            style={[s.segment, large && { flex: 0 }, mode === value && s.selected]}
          >
            <Text style={[s.action, ink]}>{value === 'week' ? w.title : w.month}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.row}>
        {control('‹', () => browse(-1), month ? t.day.previousMonth : w.previous)}
        <View style={s.period}>
          <Text
            accessibilityLiveRegion="polite"
            accessibilityLabel={range(visible, Platform.OS !== 'web' && years ? 'year' : 'full')}
            aria-describedby={years ? rangeId : undefined}
            style={[s.periodTitle, ink]}
          >
            {range(visible, 'short')}
          </Text>
          {years ? (
            <Text nativeID={rangeId} accessible={false} aria-hidden style={{ color: theme.muted }}>
              {years}
            </Text>
          ) : null}
        </View>
        {control('›', () => browse(1), month ? t.day.nextMonth : w.next)}
      </View>
      {from !== start(today) &&
        control(calendarLoadWords[locale].backToToday, () =>
          select({ anchor: today, action: 'browse' }),
        )}
      {error ? (
        <View style={s.message}>
          <Text accessibilityRole="alert" style={{ color: theme.danger }}>
            {visible === from ? error : range(from, 'year') + '. ' + error}
          </Text>
          {control(t.retry, reload)}
        </View>
      ) : null}
      {shown ? (
        <LoadGrid
          large={large}
          days={shown.days}
          month={month ? visible : null}
          locale={locale}
          w={w}
          timeZone={timeZone}
          today={today}
          theme={theme}
          onOpenDay={openDay}
        />
      ) : !error ? (
        <Text style={[s.message, ink]}>{t.loading}</Text>
      ) : null}
    </ScrollView>
  );
}

const s = themedStyles(() => ({
  screen: { paddingVertical: 8, gap: 10 },
  row: {
    marginHorizontal: 14,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switcher: {
    flexDirection: 'row',
    marginHorizontal: 14,
    padding: 3,
    borderRadius: 14,
    backgroundColor: colors.soft,
  },
  segment: { flex: 1, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: colors.card },
  period: { flex: 1, alignItems: 'center' },
  periodTitle: { fontSize: 17, fontWeight: '700', textAlign: 'center' },
  salon: { fontSize: 15, fontWeight: '600', flexShrink: 1, minWidth: 0, paddingRight: 8 },
  title: { maxWidth: '100%', marginRight: 'auto', fontSize: 26, fontWeight: '800' },
  control: {
    maxWidth: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 22,
    paddingHorizontal: 5,
  },
  action: { maxWidth: '100%', fontSize: 15, fontWeight: '600' },
  message: { marginHorizontal: 14 },
}));
