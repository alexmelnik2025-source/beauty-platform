import { useEffect, useId, useMemo, useState } from 'react';
import {
  BackHandler,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import type { CalendarViewport } from '../CalendarGrid';
import { useCalendarNavigation } from '../calendarNavigation';
import type { BusinessApi, Locale, Calendar } from '../api';
import { monthWeeks, weekLoad, type LoadDay } from '../calendarLoad';
import { addDays, calendarDate, dayTitle } from '../day';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Pressable } from '../ui';
import { monthStart, weekStart } from '../week';
import { LoadGrid, loadThemes } from './LoadGrid';
import type { SalonChoice } from './SalonsScreen';

type Selection = { from: string; action: 'open' | 'browse' | 'refresh' };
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
  onBack,
}: Props) {
  const { mode, timeZone, jump } = useCalendarNavigation();
  function openDay(date: string, hour?: number) {
    jump.current = hour === undefined ? null : { date, hour, viewport };
    onOpenDay(date);
  }
  const w = t.week;
  const theme = loadThemes[useColorScheme() === 'dark' ? 'dark' : 'light'];
  const month = mode === 'month';
  const start = month ? monthStart : weekStart;
  const { orgId, locationId, role } = salon;
  const [selection, select] = useState<Selection>(() => ({ from: start(date), action: 'open' }));
  const { from, action } = selection;
  // Share in-flight reads and neighbouring months' boundary weeks. Keep only summaries.
  const cache = useMemo(
    () => ({
      weeks: new Map<string, LoadDay[]>(),
      pending: new Map<string, Promise<LoadDay[]>>(),
    }),
    [api, orgId, locationId, role, today],
  );
  const [result, setResult] = useState<{
    selection: Selection;
    cache: typeof cache;
    shown?: { from: string; days: LoadDay[] };
    failure?: { cause: unknown };
  } | null>(null);
  const current = result?.selection === selection && result.cache === cache ? result : null;
  const shown = result?.cache === cache ? result.shown : undefined;
  const error = current?.failure ? errorText(current.failure.cause, t) : '';
  const reload = () => select({ from, action: 'refresh' });

  useEffect(() => {
    let active = true;
    const starts = month ? monthWeeks(from) : [from];
    function read(monday: string) {
      const pending = cache.pending.get(monday);
      if (pending) return pending;
      const ready = cache.weeks.get(monday);
      if (action !== 'refresh' && ready) return ready;
      const request = api
        .calendarRange(orgId, locationId, monday, addDays(monday, 6))
        .then((calendar) => {
          const days = weekLoad(calendar, monday, today);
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
          if (active) setResult({ selection, cache, shown: { from, days: weeks.flat() } });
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
  }, [api, orgId, locationId, cache, selection, from, action, month, today]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const browse = (step: -1 | 1) =>
    select(({ from }) => ({
      from: month ? monthStart(from, step) : addDays(from, step * 7),
      action: 'browse',
    }));
  function range(first: string, full: boolean) {
    if (month)
      return new Intl.DateTimeFormat(locale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(first));
    const last = addDays(first, 6);
    const format = full ? dayTitle : calendarDate;
    return [format(first, locale), format(last, locale)].join(full ? ' – ' : '–');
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
  const ink = { color: theme.ink };
  function control(label: string, press: () => void, name = label, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={press}
        style={({ pressed }) => [
          s.control,
          name !== label && { backgroundColor: theme.card },
          pressed && { opacity: 0.6 },
        ]}
      >
        <Text style={[s.action, ink]}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={s.screen}
      refreshControl={<RefreshControl refreshing={!current} onRefresh={reload} />}
    >
      <View style={s.row}>
        {control(w.back, onBack)}
        <Text style={[s.salon, { color: theme.muted }]}>{salon.locationName}</Text>
      </View>
      <View style={[s.row, s.wrap]}>
        <Text accessibilityRole="header" style={[s.title, ink]}>
          {month ? w.month : w.title}
        </Text>
        <View style={[s.dates, s.wrap]}>
          <Text
            accessibilityLiveRegion="polite"
            accessibilityLabel={range(visible, true)}
            accessibilityHint={years || undefined}
            aria-describedby={years ? rangeId : undefined}
            style={{ color: theme.muted }}
          >
            {range(visible, false)}
          </Text>
          {years ? (
            <Text nativeID={rangeId} accessible={false} aria-hidden style={{ color: theme.muted }}>
              {years}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={[s.row, s.controls]}>
        {control('‹', () => browse(-1), month ? t.day.previousMonth : w.previous)}
        {control(
          month ? w.thisMonth : w.thisWeek,
          () => select({ from: start(today), action: 'browse' }),
          undefined,
          from === start(today),
        )}
        {control('›', () => browse(1), month ? t.day.nextMonth : w.next)}
      </View>
      {error ? (
        <View style={s.message}>
          <Text accessibilityRole="alert" style={{ color: theme.danger }}>
            {visible === from ? error : range(from, true) + '. ' + error}
          </Text>
          {control(t.retry, reload)}
        </View>
      ) : null}
      {shown ? (
        <LoadGrid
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

const s = StyleSheet.create({
  screen: { paddingVertical: 8, gap: 10 },
  row: {
    marginHorizontal: 14,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dates: { flexDirection: 'row', gap: 6, maxWidth: '100%' },
  wrap: { flexWrap: 'wrap' },
  salon: { fontSize: 15, fontWeight: '600', flexShrink: 1, minWidth: 0, paddingRight: 8 },
  title: { fontSize: 26, fontWeight: '800' },
  controls: { justifyContent: 'flex-start' },
  control: {
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 22,
    paddingHorizontal: 5,
  },
  action: { fontSize: 15, fontWeight: '600' },
  message: { marginHorizontal: 14 },
});
