import { useContext, useRef, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import type { Locale, OpenVisits } from '../api';
import { dateRange, isScheduleDate, weekdayName } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { OfflineError } from '../network';
import { pluralForm } from '../plural';
import { BusinessNetworkContext, Button, colors, ErrorText, Heading, Pressable } from '../ui';
import { LoadingSkeleton } from './HistoryScreen';
import { useInlineError } from './SalonDraft';
import { openVisitDays, type OpenVisit } from './openVisitDays';
import { openVisitsWords } from './openVisitsWords';
import type { OpenVisitsState } from './useOpenVisits';
import { themedStyles } from '../theme';

/** "Не закрыто 16 визитов", the days and the button: the one thing to do above the news. */
export function OpenVisitsCard({
  list,
  t,
  locale,
  salonName,
  onOpen,
}: {
  list: OpenVisits;
  t: Dictionary;
  locale: Locale;
  salonName?: string;
  onOpen: () => void;
}) {
  const w = t.notifications.openVisits;
  const summary = (list.days ?? []).filter((day) => isScheduleDate(day?.date));
  const days = summary.slice(0, 3).map(({ date }) => dateRange(date, date, locale));
  if (summary.length > 3) days.push(`+${summary.length - 3}`);
  return (
    <View testID="open-visits" style={styles.black}>
      <Text style={styles.count}>
        {fill(w.count[pluralForm(locale, list.total)], { n: String(list.total) })}
      </Text>
      {!!salonName && <Text style={styles.days}>{salonName}</Text>}
      {days.length > 0 && <Text style={styles.days}>{days.join(' · ')}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={w.title}
        onPress={onOpen}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.actionText}>{w.title}</Text>
      </Pressable>
    </View>
  );
}

/** The card could not be read or renewed; keep retry available when navigation clears the banner. */
export function OpenVisitsFailure({
  state,
  t,
  incomplete,
}: {
  state: OpenVisitsState;
  t: Dictionary;
  incomplete?: boolean;
}) {
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  if (!state.failure && (!incomplete || state.loading)) return null;
  const message = !state.failure
    ? t.notifications.openVisits.loadError
    : state.failure instanceof OfflineError
      ? inlineError(t.error.network)
      : errorText(state.failure, t);
  if (!message) return null;
  return (
    <>
      <ErrorText>
        {message === t.error.generic ? t.notifications.openVisits.loadError : message}
      </ErrorText>
      <Button
        kind="secondary"
        label={t.retry}
        a11yLabel={`${t.retry}: ${t.notifications.openVisits.title}`}
        onPress={state.load}
      />
    </>
  );
}

/** The scrolling part of both screens; the visit card takes its place and gives the offset back. */
export function OpenVisitsList({
  state,
  offset,
  leaving,
  children,
}: {
  state: OpenVisitsState;
  offset: RefObject<number>;
  leaving: RefObject<boolean>;
  children: ReactNode;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const restored = useRef(false);
  return (
    <ScrollView
      ref={scroll}
      testID="open-visits-list"
      // In a browser the refresh wrapper takes this style and must keep the list scrollable.
      style={styles.list}
      contentContainerStyle={styles.screen}
      refreshControl={
        <RefreshControl
          refreshing={state.loading && !!state.list}
          onRefresh={() => void state.load()}
        />
      }
      scrollEventThrottle={16}
      onScroll={(event) => {
        // A browser reports the end of a scroll late, when this list is gone and its offset is 0.
        if (!leaving.current) offset.current = event.nativeEvent.contentOffset.y;
      }}
      onContentSizeChange={() => {
        if (restored.current) return;
        restored.current = true;
        if (offset.current > 0) scroll.current?.scrollTo({ y: offset.current, animated: false });
      }}
    >
      {children}
    </ScrollView>
  );
}

/** «Закрыть визиты»: first only the days with visits not closed yet. */
export function OpenVisitsScreen({
  state,
  t,
  locale,
  salonName,
  showStaff,
  offset,
  onDay,
  onBack,
}: {
  state: OpenVisitsState;
  t: Dictionary;
  locale: Locale;
  salonName?: string;
  showStaff: boolean;
  /** Where the list was scrolled to; the day takes the place of this screen. */
  offset: RefObject<number>;
  onDay: (date: string) => void;
  onBack: () => void;
}) {
  const n = t.notifications;
  const w = n.openVisits;
  const { list, loading } = state;
  const leaving = useRef(false);
  const { days, incomplete } = openVisitDays(list);
  return (
    <OpenVisitsList state={state} offset={offset} leaving={leaving}>
      <View style={styles.back}>
        <Button kind="link" label={`‹ ${n.title}`} onPress={onBack} />
      </View>
      <Heading>{w.title}</Heading>
      {!!salonName && <Text style={styles.salon}>{salonName}</Text>}
      {!!list?.total && <Text style={styles.hint}>{w.hint}</Text>}
      <OpenVisitsFailure state={state} t={t} incomplete={incomplete} />
      {!list ? (
        loading && <LoadingSkeleton label={t.loading} />
      ) : list.total === 0 ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.hint}>
          {w.empty}
        </Text>
      ) : days.length > 0 ? (
        <View role="list" style={styles.card}>
          {days.map(({ date, count, visits }, i) => {
            const title = dateRange(date, date, locale);
            const weekday = weekdayName(new Date(date).getUTCDay() || 7, locale);
            const details = [
              weekday.charAt(0).toLocaleUpperCase() + weekday.slice(1),
              // Names only when every visit of the day is here: one more may be a colleague's.
              showStaff && visits.length >= count && staffOfVisits(visits, locale),
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <View key={date} role="listitem" style={i > 0 && styles.divided}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    title,
                    details,
                    fill(w.count[pluralForm(locale, count)], { n: String(count) }),
                  ].join(', ')}
                  onPress={() => {
                    if (leaving.current) return;
                    leaving.current = true;
                    onDay(date);
                  }}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
                >
                  <View style={styles.words}>
                    <Text style={styles.client}>{title}</Text>
                    <Text style={styles.details}>{details}</Text>
                  </View>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{count}</Text>
                  </View>
                  <Text aria-hidden style={styles.chevron}>
                    ›
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}
    </OpenVisitsList>
  );
}

/** "Ilya", or "4 мастера" when the day has visits of several. */
function staffOfVisits(visits: OpenVisit[], locale: Locale) {
  const names = new Set(visits.map((visit) => visit.staffName));
  if (names.size === 1) return visits[0]!.staffName;
  return `${names.size} ${openVisitsWords[locale].staff[pluralForm(locale, names.size)]}`;
}

const styles = themedStyles(() => ({
  black: { backgroundColor: colors.accent, borderRadius: 18, padding: 16, gap: 4 },
  count: { color: colors.onAccent, fontSize: 18, fontWeight: '700' },
  days: { color: colors.line, fontSize: 15 },
  action: {
    marginTop: 12,
    minHeight: 48,
    borderRadius: 13,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  actionText: { color: colors.ink, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  list: { flex: 1 },
  screen: { padding: 20, gap: 12 },
  back: { alignItems: 'flex-start' },
  salon: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 15 },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  divided: { borderTopWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  words: { flex: 1, minWidth: 0, gap: 2 },
  client: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  details: { color: colors.muted, fontSize: 15 },
  badge: {
    minWidth: 28,
    minHeight: 28,
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  badgeText: { color: colors.onAccent, fontSize: 14, fontWeight: '700' },
  chevron: { color: colors.muted, fontSize: 20 },
}));
