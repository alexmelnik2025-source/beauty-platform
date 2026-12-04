import { type ReactNode, memo, useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { CalendarViewport } from '../CalendarGrid';
import type { BusinessApi, Calendar, Locale } from '../api';
import { addDays, calendarDate, dayTitle } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { weekDayDescription, weekStart, weekSummary, type WeekDay } from '../week';
import type { SalonChoice } from './SalonsScreen';

type WeekSelection = { from: string; action: 'open' | 'browse' | 'refresh' };
const BROWSE_DELAY_MS = 100;

/**
 * "Tydzień" (task 214): Monday to Sunday at a glance — how many visits each day has, from when
 * to when, who works. Tapping a day opens it. A specialist sees only their own visits (the
 * server decides, as on the day screen).
 */
export function WeekScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  /** The day the screen was opened from: its week is shown first. */
  date: string;
  today: string;
  viewport: CalendarViewport;
  renderGrid: (
    calendar: Calendar,
    date: string,
    refresh: () => Promise<void>,
    lock: (v: boolean) => void,
  ) => ReactNode;
  onOpenDay: (date: string) => void;
  onBack: () => void;
}) {
  const { api, t, salon, today, onBack } = props;
  const w = t.week;
  const { orgId, locationId, role } = salon;
  const [selection, select] = useState<WeekSelection>(() => ({
    from: weekStart(props.date),
    action: 'open',
  }));
  const { from, action } = selection;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  // Keep summaries and share in-flight reads only while browsing this salon's week screen.
  const cache = useMemo(
    () => ({
      calendars: new Map<string, Calendar>(),
      days: new Map<string, WeekDay[]>(),
      pending: new Map<string, Promise<WeekDay[]>>(),
    }),
    [api, orgId, locationId, role],
  );
  const [result, setResult] = useState<{
    selection: WeekSelection;
    cache: typeof cache;
    days?: WeekDay[];
    failure?: { cause: unknown };
  } | null>(null);
  const cached = useMemo(() => cache.days.get(selection.from), [cache, selection]);
  const current = result?.selection === selection && result.cache === cache ? result : null;
  const shown = current?.days ?? cached ?? (result?.cache === cache ? result.days : undefined);
  const error = current?.failure ? errorText(current.failure.cause, t) : '';
  const loading = !current && (action === 'refresh' || !cached);
  const reload = () => select({ from, action: 'refresh' });

  useEffect(() => {
    let active = true;
    function load() {
      let read = cache.pending.get(from);
      const ready = cache.days.get(from);
      if (action !== 'refresh' && ready && !read) {
        setResult({ selection, cache, days: ready });
        return;
      }
      if (!read) {
        read = api
          .calendarRange(orgId, locationId, from, addDays(from, 6))
          .then((calendar) => {
            cache.calendars.set(from, calendar);
            const days = weekSummary(calendar, from);
            cache.days.set(from, days);
            return days;
          })
          .finally(() => cache.pending.delete(from));
        cache.pending.set(from, read);
      }
      read.then(
        (days) => active && setResult({ selection, cache, days }),
        (cause: unknown) => {
          if (active) {
            setResult((previous) => ({
              selection,
              cache,
              days: cached ?? (previous?.cache === cache ? previous.days : undefined),
              failure: { cause },
            }));
          }
        },
      );
    }

    // Delay only a new range request. A return to a week already loading shares its response.
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (action === 'browse' && !cache.days.has(from) && !cache.pending.has(from)) {
      timer = setTimeout(load, BROWSE_DELAY_MS);
    } else {
      load();
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, orgId, locationId, cache, selection, from, action, cached]);

  const toggle = useCallback((day: string) => {
    setExpanded((previous) => (previous === day ? null : day));
    setLocked(false);
  }, []);

  // Android "back" closes the week instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const shownFrom = shown?.[0]?.date ?? from;
  const through = addDays(shownFrom, 6);

  return (
    <ScrollView
      ref={props.viewport}
      scrollEnabled={!locked}
      contentContainerStyle={styles.screen}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
    >
      <View style={styles.top}>
        <Button kind="link" label={w.back} onPress={onBack} />
        <Text style={styles.salon}>{salon.locationName}</Text>
      </View>
      <View style={styles.row}>
        <Heading>{w.title}</Heading>
        <Text
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${dayTitle(shownFrom, props.locale)} – ${dayTitle(through, props.locale)}`}
          style={styles.muted}
        >
          {calendarDate(shownFrom, props.locale)}–{calendarDate(through, props.locale)}
        </Text>
      </View>
      <View style={styles.row}>
        <Button
          kind="secondary"
          compact
          label="‹"
          a11yLabel={w.previous}
          onPress={() => select(({ from }) => ({ from: addDays(from, -7), action: 'browse' }))}
        />
        <Button
          kind="secondary"
          compact
          label={w.thisWeek}
          onPress={() => select({ from: weekStart(today), action: 'browse' })}
          disabled={from === weekStart(today)}
        />
        <Button
          kind="secondary"
          compact
          label="›"
          a11yLabel={w.next}
          onPress={() => select(({ from }) => ({ from: addDays(from, 7), action: 'browse' }))}
        />
      </View>
      {error ? (
        <>
          <ErrorText>
            {shownFrom === from
              ? error
              : `${dayTitle(from, props.locale)} – ${dayTitle(addDays(from, 6), props.locale)}. ${error}`}
          </ErrorText>
          <Button kind="secondary" label={t.day.refresh} onPress={reload} />
        </>
      ) : null}
      {shown ? (
        <WeekGrid
          gridLabel={t.touch.grid}
          expanded={expanded}
          toggle={toggle}
          grid={
            expanded &&
            shown.some((day) => day.date === expanded) &&
            cache.calendars.has(shownFrom) &&
            props.renderGrid(
              cache.calendars.get(shownFrom)!,
              expanded,
              async () => {
                const updated = await api.calendarRange(
                  orgId,
                  locationId,
                  shownFrom,
                  addDays(shownFrom, 6),
                );
                cache.calendars.set(shownFrom, updated);
                const days = weekSummary(updated, shownFrom);
                cache.days.set(shownFrom, days);
                setResult({ selection, cache, days });
              },
              setLocked,
            )
          }
          days={shown}
          w={w}
          today={today}
          locale={props.locale}
          onOpenDay={props.onOpenDay}
        />
      ) : !error ? (
        <Text style={styles.muted}>{t.loading}</Text>
      ) : null}
    </ScrollView>
  );
}

const WeekGrid = memo(function WeekGrid({
  days,
  gridLabel,
  expanded,
  toggle,
  grid,
  w,
  today,
  locale,
  onOpenDay,
}: {
  gridLabel: string;
  expanded: string | null;
  toggle: (day: string) => void;
  grid: ReactNode;
  days: WeekDay[];
  w: Dictionary['week'];
  today: string;
  locale: Locale;
  onOpenDay: (date: string) => void;
}) {
  const total = days.reduce((sum, day) => sum + day.visits, 0);
  return (
    <>
      <Text style={styles.section}>{fill(w.total, { n: String(total) })}</Text>
      {days.map((d) => (
        <WeekRow
          key={d.date}
          d={d}
          w={w}
          today={today}
          locale={locale}
          gridLabel={gridLabel}
          expanded={expanded === d.date}
          grid={expanded === d.date ? grid : null}
          toggle={toggle}
          onOpenDay={onOpenDay}
        />
      ))}
      <Text style={styles.small}>{w.hint}</Text>
    </>
  );
});

const WeekRow = memo(function WeekRow({
  d,
  w,
  today,
  locale,
  gridLabel,
  expanded,
  grid,
  toggle,
  onOpenDay,
}: {
  d: WeekDay;
  w: Dictionary['week'];
  today: string;
  locale: Locale;
  gridLabel: string;
  expanded: boolean;
  grid: ReactNode;
  toggle: (day: string) => void;
  onOpenDay: (date: string) => void;
}) {
  const description = weekDayDescription(d, w);
  const title = `${dayTitle(d.date, locale)}${d.date === today ? ` · ${w.today}` : ''}`;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${description}`}
        onPress={() => onOpenDay(d.date)}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        <Card>
          <Text style={[styles.day, d.date === today && styles.today]}>{title}</Text>
          <Text style={d.visits > 0 ? styles.visits : styles.muted}>{description}</Text>
        </Card>
      </Pressable>
      <Button
        kind="link"
        compact
        label={gridLabel}
        a11yLabel={gridLabel + ' · ' + calendarDate(d.date, locale)}
        expanded={expanded}
        onPress={() => toggle(d.date)}
      />
      {expanded && grid}
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  top: {
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  salon: { color: colors.accent, fontWeight: '700', fontSize: 15, flexShrink: 1, minWidth: 0 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  section: { marginTop: 8, fontSize: 13, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  day: { fontSize: 17, fontWeight: '600', color: colors.ink },
  today: { fontWeight: '800' },
  visits: { color: colors.ink, fontSize: 15 },
});
